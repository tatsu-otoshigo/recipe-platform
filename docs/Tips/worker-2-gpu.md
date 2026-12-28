# Worker-2でRX 7800 XTを使う実習

既存のCP-1とWorker-1にGPU専用ノードを1台追加し、Pod内のvLLMで対話する。
2026-12-27に試した構成。通常のアプリはWorker-1で稼働した。

検証時のホストはUbuntu、カーネル7.0.0-44-generic、メモリ約30 GiB。ゲストはUbuntu 24.04、GPUは16 GiB。ホストのカーネル、ゲストのカーネル、Pod内のROCmの版をそれぞれ記録する。
コマンドは各節の実行場所でBashから順に実行し、確認結果が異なればそこで止める。

| いまの状態 | 始める場所 |
|---|---|
| 実習用のWorker-2が起動済みで、行列演算まで確認済み | [既存CP-1に参加する](#既存cp-1に参加する) |
| rx7800 が Running | [対話と計測](#対話と計測) |
| GPU行列演算まで成功したディスクがあり、参加前に復元済み | [実習用ディスク](#実習用ディスク) |
| 新しいホスト・VM | [ホストとGPU](#ホストとgpu) |
| 実習終了を利用者が指示した | [参加前に戻す](#参加前に戻す) |

物理ホストの vfio-pci がGPUと音声を確保し、QEMUが両方をWorker-2に渡す。
ゲストのamdgpuが提供するデバイスをAMD Device Pluginがkubeletに登録する。
スケジューラは `amd.com/gpu: 1` を要求したPodを配置し、プラグインがデバイスを割り当てる。

## ホストとGPU

Ubuntu物理ホストのBashでリポジトリ直下から実行する。別の端末では変数を再設定する。

```bash
export LIBVIRT_DEFAULT_URI=qemu:///system
virsh list --all
virsh net-dumpxml default
virsh pool-info images
lspci -nnk -s 03:00
lspci -nnk -s 0e:00.0
ls -l /sys/bus/pci/devices/0000:03:00.{0,1}/iommu_group/devices/
ls -l /dev/dri/by-path/
grep -H enabled /sys/class/drm/card*-*/enabled
```

このホストでは内蔵GPU `0e:00.0`（amdgpu）にモニターを接続した。
RX 7800 XT `03:00.0`（1002:747e）と音声 `03:00.1`（1002:ab30）はそれぞれ単独のIOMMUグループだった。
別環境ではIOMMUの有効化、グループ内の全機能、表示先、同一IDの別カードの有無を確認する。
ID指定は同じIDの全デバイスに効く。ホストの表示や他の機器を巻き込む場合は適用を中止する。

### 起動時にVFIOへ固定する

設定済みなら次の確認へ進む。初回のみ、復旧用の旧カーネルとinitrd、設定のバックアップを確保し、変更対象を確認する。
検証機ではUbuntuの `/etc/initramfs-tools/modules` に次の1行を設定した。

```text
vfio-pci ids=1002:747e,1002:ab30 disable_idle_d3=1
```

```bash
kver=$(uname -r)
backup=$(sudo mktemp -d /var/backups/worker2-vfio.XXXXXXXX)
echo "$backup"
sudo cp -a /etc/initramfs-tools/modules "/boot/initrd.img-$kver" "$backup/"
sudoedit /etc/initramfs-tools/modules
sudo update-initramfs -u -k "$kver"
lsinitramfs "/boot/initrd.img-$kver" | grep -E 'vfio[-_]pci|conf/modules'
```

バックアップ先を控える。更新エラー時は電源操作を見合わせ、退避した同じ版のmodulesとinitrdを復元する。
正常時は作業保存と電源操作の合意後に通常シャットダウンし、電源を入れる。
起動不能時はGRUBの詳細オプションから更新前のカーネルを選ぶ。共通設定は今後のinitrd再生成にも反映される。

### 起動前と通常停止後の確認

ホストの起動後とWorker-2の停止後に実行する。ゲスト使用中のPCI設定空間へのアクセスは避ける。

```bash
lspci -nnk -s 03:00
cat /sys/module/vfio_pci/parameters/disable_idle_d3
cat /sys/bus/pci/devices/0000:03:00.{0,1}/power_state
cat /sys/bus/pci/devices/0000:03:00.{0,1}/power/runtime_status
ls -l /dev/vfio/
sudo setpci -s 03:00.0 0.l
sudo setpci -s 03:00.1 0.l
journalctl -b -k --no-pager | grep -Ei 'vfio|03:00|amdgpu|IOMMU|Oops:|BUG:'
```

両機能が `vfio-pci`、各グループのデバイスが存在し、順に `Y`、両方 `D0`・`active`、PCI応答が `747e1002`・`ab301002` なら進む。カーネル更新後にも確認する。

| 症状 | 実機での切り分け |
|---|---|
| VM終了時にamdgpuのsysfs重複、初期化失敗、Oops、ホスト再起動が停止 | ホストへ動的にGPUを返す際に発生。起動時からVFIO固定、XMLの両機能を `managed="no"` にした。再起動停止の原因は未確定 |
| 2回目のVM停止で電源遷移やMSIに失敗 | ホストで `disable_idle_d3=1` を追加。待機電力が増える可能性がある |
| ゲスト待機後にSMU・VCN復帰失敗、ホストでPCI応答が `ffffffff` | ゲスト側も `amdgpu.runpm=0` に設定。PCI応答異常、VMのpaused・in shutdown、リセット失敗時は起動の反復を中止し、両側のログを保存。強制停止・手動リセット・再バインド・ホスト電源操作は別途判断する |

## VMの初回作成

[libvirtの基本構成](../../infra/libvirt/README.md) のdefaultネットワークとimagesプールを使う。
[Worker-2.xml](../../infra/libvirt/domains/Worker-2.xml) は実習時の定義で、4 vCPU、14 GiB、Q35、OVMF、仮想VGA、GPUと音声を含む。ホストのPCIアドレスとゲスト内の番号は異なる。
`on_reboot=destroy` によりゲスト再起動時はドメインが停止する。通常停止後にPCI応答を確認し、ホストで起動し直す。

以下は新規作成専用。既存VM・同名ボリューム・MAC重複があれば中止する。ホストでOVMF、cloud-image-utils、qemu-utilsを用意し、[SSH鍵の準備](kubeadm-k8s-deploy.md#21-ホストでssh鍵を準備する) を済ませる。

```bash
virsh vol-list images
virsh net-dhcp-leases default
work=$(mktemp -d)
base=https://cloud-images.ubuntu.com/noble/current
img=noble-server-cloudimg-amd64.img
curl -fSL "$base/$img" -o "$work/$img"
curl -fSL "$base/SHA256SUMS" -o "$work/SHA256SUMS"
(cd "$work" && grep -F "$img" SHA256SUMS | sha256sum -c -)
```

対象が `OK` なら続行。配布版は更新される。鍵は自分の公開鍵を使う。

```bash
seed=infra/libvirt/cloud-init/Worker-2
sed "s|SSH_PUBLIC_KEY|$(cut -d' ' -f1,2 ~/.ssh/id_ed25519.pub)|" "$seed/user-data.yaml.example" > "$work/user-data"
cloud-localds "$work/Worker-2.iso" "$work/user-data" "$seed/meta-data.yaml"
qemu-img resize -f qcow2 "$work/$img" 68G
virsh vol-create-as images Worker-2.qcow2 68G --format qcow2
virsh vol-upload --pool images Worker-2.qcow2 "$work/$img"
virsh vol-create-as images Worker-2.iso "$(stat -c%s "$work/Worker-2.iso")" --format raw
virsh vol-upload --pool images Worker-2.iso "$work/Worker-2.iso"
sed -e 's/Worker-2-k8s.qcow2/Worker-2.qcow2/' -e 's/14336/18432/' infra/libvirt/domains/Worker-2.xml > "$work/base.xml"
virsh define --validate "$work/base.xml"
virsh start Worker-2
virsh domifaddr Worker-2
```

DHCPのIPv4を使い `ssh -i ~/.ssh/id_ed25519 ubuntu@<IPv4>` で入る。初回はホスト鍵を照合する。
ゲストで次を実施。検証時は初期カーネル6.8系で追加モジュールを導入した。

```bash
cloud-init status --wait
sudo apt-get update
sudo apt-get install linux-firmware rocminfo pciutils python3-venv
# 初期カーネルでamdgpuが見つからない場合のみ追加する
modinfo amdgpu >/dev/null || sudo apt-get install linux-modules-extra-$(uname -r)
sudo usermod -aG render,video ubuntu
echo 'GRUB_CMDLINE_LINUX_DEFAULT="$GRUB_CMDLINE_LINUX_DEFAULT amdgpu.runpm=0"' | sudo tee /etc/default/grub.d/99-gpu-lab.cfg
sudo update-grub
sudo poweroff
```

ホストで `virsh domstate Worker-2` が停止を示し、VFIO・PCIの確認が通ったら次の差分を作る。
各段階で親を保存する。子がある間は親への書き込みや親の直接起動を避ける。

```bash
virsh vol-create-as images Worker-2-hwe.qcow2 68G --format qcow2 --backing-vol Worker-2.qcow2 --backing-vol-format qcow2
sed 's/Worker-2.qcow2/Worker-2-hwe.qcow2/' "$work/base.xml" > "$work/hwe.xml"
virsh define --validate "$work/hwe.xml"
virsh start Worker-2
```

ゲストでHWEカーネルを導入する。旧ゲストでの失敗を再現せずに進められるよう、ここでは先に更新する。

```bash
sudo apt-get update
sudo apt-get install --no-install-recommends linux-image-generic-hwe-24.04
sudo poweroff
```

ホストで停止とPCI応答を確認後、`virsh start Worker-2` を実行する。

## ゲストで行列演算を確認する

Worker-2のubuntuユーザーで実行する。

```bash
uname -r
sudo cat /sys/module/amdgpu/parameters/runpm
ls -l /dev/kfd /dev/dri/renderD*
rocminfo | grep -E 'gfx1101|7800'
python3 -m venv ~/gpu
~/gpu/bin/pip install --no-cache-dir numpy
~/gpu/bin/pip install --no-cache-dir --index-url https://download.pytorch.org/whl/rocm7.1 torch==2.10.0+rocm7.1
~/gpu/bin/python
```

Pythonで次を入力する。PyTorchのROCm版でもデバイス名に `cuda` を使う。

```python
import torch
assert torch.version.hip and torch.cuda.is_available()
a = torch.arange(1024, dtype=torch.float32, device="cuda").reshape(32, 32)
b = torch.eye(32, device="cuda") * 3
y = a @ b
torch.cuda.synchronize()
assert y.is_cuda and torch.equal(y.cpu(), torch.arange(1024).reshape(32, 32) * 3)
print(y.device, y.sum().item())
exit()
```

期待値は `cuda:0 1571328.0`。6.8.0-155ではrocminfoに成功してもhipBLAS初期化時に仮想アドレス予約が失敗した。
詳細ログではGPUの仮想アドレス予約に失敗していた。空き約16 GBで32 MiBの確保に失敗し、ゲストを7.0.0-56-genericに更新すると同じテストが待機前後と作業コピーで成功した。
`runpm=0` と `gfx1101` を確認し、`sudo dmesg | grep -Ei 'amdgpu|SMU|VCN'` で復帰失敗がなければ `sudo poweroff` で停止する。

## 実習用ディスク

ディスクの依存関係は次の通り。親のパスも含めて保管する。

```text
Worker-2.qcow2       Ubuntu 24.04、ゲスト省電力設定
└── Worker-2-hwe.qcow2   HWEカーネル、PyTorch、クラスタ参加前
    └── Worker-2-k8s.qcow2   クラスタ参加、コンテナイメージ
```

物理ホストで3台の状態を確認する。参加前のWorker-2が停止し、vdaがHWEの親、同名の子が存在せず、起動前のVFIO確認が通った場合に限って作成する。

```bash
export LIBVIRT_DEFAULT_URI=qemu:///system
virsh list --all
virsh domblklist Worker-2
virsh vol-list images
virsh dumpxml --inactive Worker-2 > "$HOME/Worker-2-hwe-$(date +%s).xml"
df -h /var/lib/libvirt
free -h
```

```bash
virsh vol-create-as images Worker-2-k8s.qcow2 100G --format qcow2 --backing-vol Worker-2-hwe.qcow2 --backing-vol-format qcow2
virsh define --validate infra/libvirt/domains/Worker-2.xml
virsh domblklist Worker-2
```

vdaが `Worker-2-k8s.qcow2` と出たら、停止中のVMだけを順に起動する。
初回のコンテナイメージは圧縮時約9.5 GB。展開時は親と差分を含めた物理ホストの空き容量にも注意する。

```bash
virsh start CP-1
virsh start Worker-1
virsh start Worker-2
virsh domifaddr Worker-2
```

ゲストで `df -h /` を確認する。検証時は初回起動時の自動拡張で約96 GiBになった。68 GiBのままなら `lsblk` と `findmnt /` で対象を確認し、ルートがext4の /dev/vda1 の場合のみ `sudo growpart /dev/vda 1` と `sudo resize2fs /dev/vda1` を順に実行する。

## 既存CP-1に参加する

ここからは、GPUで行列演算ができるUbuntu 24.04のWorker-2を、稼働中のクラスタに追加する。参加前の差分ディスクで起動済みなら、この節から始める。既存のCP-1がAPIと認証局を持っているので、今回は **Worker-2で一度だけ `kubeadm join`** を実行する。`kubeadm init` やFlannelの再適用は行わない。

| チェックポイント | 自分で確認する結果 |
|---|---|
| [接続先](#1-接続先を確認する) | クラスタには2台、SSH先は `worker-2` |
| [ゲストの準備](#2-worker-2の通信とコンテナ実行環境を準備する) | containerdが起動し、CRI経由で応答する |
| [参加](#4-参加設定を読んでからjoinする) | 3台がReady、Worker-2に専用taintが付く |
| [GPUの登録](#gpuをpodへ割り当てる) | Worker-2に `amd.com/gpu` が1つ現れる |
| [割り当て](#7-推論podからgpuを確認する) | rx7800がworker-2でRunning、Pod内で `gfx1101` を確認できる |
| [推論](#対話と計測) | 質問への応答とGPU負荷の変化を確認できる |

### 1. 接続先を確認する

> **今回の実習はここから。** 物理ホストで `virsh -c qemu:///system domblklist Worker-2` を実行すると、vdaは `Worker-2-hands-on.qcow2`。行列演算を確認した親から作った実習用の差分ディスクで起動済み。前節の差分作成とVM起動は済んでいる。

物理ホストでターミナルを2つ開く。**端末A** はリポジトリでkubectlを操作する。**端末B** はSSHでWorker-2へ入る。CP-1で必要な操作は端末AからSSHで実行する。この節の変数は端末ごとに保持されるので、途中で端末Aを閉じた場合はこの節で設定し直す。

**端末A・物理ホスト** で接続先と既存アプリの状態を記録する。

```bash
cd ~/projects/recipe-platform
kubectl config current-context
kubectl cluster-info
kubectl get nodes -o wide
kubectl get pods -A -o wide
virsh -c qemu:///system domifaddr Worker-2
```

`current-context` は接続設定の名前、`cluster-info` は実際のAPIの宛先を表示する。`-A` は全Namespace、`-o wide` はIPや配置先まで表示する指定。ここで対象を間違えると、後続のkubectlが別クラスタを変更する。

**期待結果（主要列を抜粋）**

```text
Kubernetes control plane is running at https://192.168.122.10:6443

NAME       STATUS   ROLES           VERSION   INTERNAL-IP
cp-1       Ready    control-plane   v1.37.3   192.168.122.10
worker-1   Ready    worker          v1.37.3   192.168.122.11
```

既存アプリのPodがReadyで、ノードがこの2台なら進む。すでにworker-2があれば [参加後の確認](#5-参加とネットワークを確かめる) に進む。
`virsh` のIPv4欄は今回 `192.168.122.242/24`。DHCPのため、下の入力では手元の値から `/24` を外す。

**端末A・物理ホスト** で接続情報を変数に入れる。`read` の行は1行ずつ実行し、入力を済ませてから次の行へ進む。実習用VMを復元した端末では `recipe-k8s` と検証時のホスト鍵一覧を使う。新規作成した場合は初回作成時の鍵と、照合済みのホスト鍵一覧に合わせる。

```bash
read -rp 'Worker-2 IPv4: ' addr
worker="ubuntu@$addr"
worker_key="$HOME/.ssh/recipe-k8s"
known="$HOME/projects/worker2-gpu-passthrough-lab/stage4/known"
read -rp 'CP-1 SSH user: ' cp_user
cp_host="${cp_user}@192.168.122.10"
command -v envsubst
ssh "$cp_host" 'hostname; sudo -n kubeadm version -o short'
ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" 'hostname; sudo -n true'
```

入力例はWorker-2のIPv4が `192.168.122.242`、CP-1のSSHユーザーはホストと同じなら `whoami` の結果を使う。`envsubst` は後でYAMLの変数を展開する。見つからなければホストで `sudo apt-get install gettext-base` を実行する。
順に `/usr/bin/envsubst`、`cp-1`、`v1.37.3`、`worker-2` が出ること。`sudo -n` はパスワード入力が必要ならエラーで止まる。ホスト鍵が一致しない場合はVMのコンソールから `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` で照合する。

**端末B・物理ホスト** からWorker-2に接続する。IPが異なるときは読み替える。

```bash
ssh -i ~/.ssh/recipe-k8s -o UserKnownHostsFile=~/projects/worker2-gpu-passthrough-lab/stage4/known -o StrictHostKeyChecking=yes ubuntu@192.168.122.242
```

**端末B・Worker-2** で開始状態を確認する。

```bash
hostname
uname -r
df -h /
swapon --show
ls -l /dev/kfd /dev/dri/renderD*
command -v containerd kubeadm kubelet kubectl
```

`worker-2`、検証時のカーネルは `7.0.0-56-generic`、ルートは約96 GiB、GPU用のデバイスが2種類見える。
今回の差分ディスクではswapも4つのコマンドのパスも空だった。swapが有効なら [OS設定](kubeadm-k8s-deploy.md#3-ノード前提準備) で無効化して再確認する。
既にcontainerdやkubeadmがある場合は、各節の確認コマンドから始める。

### 2. Worker-2の通信とコンテナ実行環境を準備する

この節と次節は **端末B・Worker-2だけ** で行う。

#### Podの通信に必要な設定

```bash
sudo modprobe overlay
sudo modprobe br_netfilter
printf '%s\n' overlay br_netfilter | sudo tee /etc/modules-load.d/gpu-lab.conf
```

`overlay` はコンテナのイメージ層と書き込み層を重ねる。`br_netfilter` はブリッジを流れるパケットをフィルタ処理に渡す。
`modprobe` は今回の起動に反映し、`tee` は次回起動用のファイルにも書く。末尾にモジュール名が2行出る。

```bash
printf '%s\n' net.ipv4.ip_forward=1 net.bridge.bridge-nf-call-iptables=1 |
  sudo tee /etc/sysctl.d/99-gpu-lab.conf
sudo sysctl -p /etc/sysctl.d/99-gpu-lab.conf
sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables
```

`-p` で今回のファイルを読み込み、最後にカーネルの現在値を読む。両方が1であれば、IPv4の転送とブリッジ上のIPv4パケットに対するiptables処理が有効。

```text
net.ipv4.ip_forward = 1
net.bridge.bridge-nf-call-iptables = 1
```

#### containerdを導入する

kubeletはCRIというインターフェースを通じてcontainerdにコンテナの作成を頼む。ここで確認するのはゲスト側のランタイム。GPU用のvLLMイメージは後でPod作成時に取得する。

```bash
sudo apt-get update
sudo apt-get install -y containerd gpg conntrack
containerd --version
sudo ls -la /etc/containerd/
```

検証時はcontainerd 2.2.1。`gpg` は次節でAPTの署名鍵を処理し、`conntrack` はネットワークの接続状態を扱う。次の `tee` は設定ファイルを作成するので、既に設定がある場合は内容を確認して上書きを避ける。

```bash
sudo mkdir -p /etc/containerd
containerd config default | sudo tee /etc/containerd/config.toml > /dev/null
grep -n SystemdCgroup /etc/containerd/config.toml
```

`SystemdCgroup = false` があれば、次のコマンドでkubeletと同じsystemdにリソース管理をそろえる。すでにtrueなら編集を省く。項目自体がなければcontainerdの版と設定形式を確認する。

```bash
sudo sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml
sudo systemctl enable --now containerd
sudo systemctl restart containerd
systemctl is-active containerd
sudo containerd config dump | grep SystemdCgroup
```

**期待結果** は `active` と `SystemdCgroup = true`。起動できなければ `sudo journalctl -u containerd -b -n 50 --no-pager` で設定の読み込みエラーを確認する。

### 3. CP-1と同じ版のKubernetesツールを入れる

**端末B・Worker-2** で実行する。端末Aで確認したCP-1が `v1.37.3` のときの例。別の版であればリポジトリのマイナー版とパッケージの版を合わせる。

```bash
repo=https://pkgs.k8s.io/core:/stable:/v1.37/deb/
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL "${repo}Release.key" | sudo gpg --dearmor -o /etc/apt/keyrings/gpu-lab.gpg
echo "deb [signed-by=/etc/apt/keyrings/gpu-lab.gpg] $repo /" |
  sudo tee /etc/apt/sources.list.d/gpu-lab.list
sudo apt-get update
apt-cache madison kubeadm kubelet kubectl
```

`signed-by` でこのリポジトリの検証に使う鍵を指定する。3つすべての一覧に `1.37.3-1.1` があることを確認する。パッケージの末尾の `-1.1` は配布用の版番号。

```bash
ver=1.37.3-1.1
sudo apt-get install -y kubeadm="$ver" kubelet="$ver" kubectl="$ver"
sudo apt-mark hold kubeadm kubelet kubectl
sudo systemctl enable kubelet
kubeadm version -o short
kubelet --version
kubectl version --client
sudo crictl --runtime-endpoint unix:///run/containerd/containerd.sock info | grep SystemdCgroup
```

| ツール | 今回の役割・期待結果 |
|---|---|
| kubeadm | 参加手続きを行う。出力は `v1.37.3` |
| kubelet | ノード上でPodを管理する。`Kubernetes v1.37.3`。参加前は設定を待って再起動を繰り返す場合がある |
| kubectl | APIを操作するクライアント。`Client Version: v1.37.3`。以降のクラスタ操作は管理設定のある端末Aで行う |
| crictl | containerdのソケットに接続する。`"SystemdCgroup": true` を確認する |

`apt-mark hold` は通常のパッケージ更新で版がずれるのを防ぐ。次のクラスタ更新時には更新対象として扱う。

### 4. 参加設定を読んでからjoinする

ここから **端末A・物理ホスト** に戻る。端末Bはログ確認用に残す。

```bash
pwd
cat infra/gpu-lab/join.yaml.template
kubectl get node worker-2 --ignore-not-found -o name
```

リポジトリ直下にいて、最後のコマンドが成功し出力が空なら未登録。[参加テンプレート](../../infra/gpu-lab/join.yaml.template) で次を確認する。

| 項目 | 動作 |
|---|---|
| `apiServerEndpoint` | Worker-2が最初に接続するCP-1のAPI。ホストの `kubectl cluster-info` と照合する |
| `token` / `caCertHashes` | 短時間の参加資格と、接続先のCA公開鍵を照合するためのハッシュ |
| `name` / `criSocket` | 登録名を `worker-2` に固定し、手順3で確認したcontainerdを指定する |
| `gpu-lab=true:NoSchedule` | 参加した瞬間から、対応するtolerationを持たない通常Podの新規配置を防ぐ |

#### 参加前にYAMLの形だけを検証する

次のコマンドはダミーの値を使い、CP-1のkubeadmに設定の書式を検証させる。ここでホスト変数、テンプレートへのパス、SSH、YAMLの形式を一度に確認できる。

```bash
JOIN_TOKEN=abcdef.0123456789abcdef CA_HASH=sha256:$(printf '%064d' 0) \
  envsubst < infra/gpu-lab/join.yaml.template |
  ssh "$cp_host" sudo -n kubeadm config validate --config /dev/stdin
```

**期待結果** は `ok`。この検査ではノード登録は発生しない。認証とネットワーク疎通の結果は次のjoinで確認する。

#### Worker-2を登録する

次のブロックは **括弧を含めて一度だけ** 実行する。発行から削除までを同じサブシェルで扱い、トークンを端末やGitに残さない。

1. CP-1で10分だけ有効な参加情報を作る。`read` が参加コマンドを分解してトークンとCAハッシュを取り出す。
2. `envsubst` がテンプレートの2変数だけを展開する。パイプとSSHでWorker-2の標準入力へ渡す。
3. Worker-2で `kubeadm join` が証明書を取得し、kubeletを起動する。終了時に `trap` がCP-1で今回発行したトークンを削除する。

```bash
(
  set +x
  set -euo pipefail
  test -r infra/gpu-lab/join.yaml.template
  test "$(kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}')" = https://192.168.122.10:6443
  test "$(ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" hostname)" = worker-2
  existing=$(kubectl get node worker-2 --ignore-not-found -o name)
  test -z "$existing"
  ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" sudo -n kubeadm version -o short
  join=$(ssh "$cp_host" sudo -n kubeadm token create --ttl 10m --print-join-command)
  read -r tool action endpoint opt JOIN_TOKEN flag CA_HASH <<< "$join"
  [[ $JOIN_TOKEN =~ ^[a-z0-9]{6}\.[a-z0-9]{16}$ ]]
  trap 'ssh "$cp_host" sudo -n kubeadm token delete "${JOIN_TOKEN%%.*}"' EXIT
  [[ $endpoint == 192.168.122.10:6443 && $CA_HASH =~ ^sha256:[a-f0-9]{64}$ ]]
  export JOIN_TOKEN CA_HASH
  envsubst '${JOIN_TOKEN} ${CA_HASH}' < infra/gpu-lab/join.yaml.template |
    ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" sudo -n kubeadm join --config /dev/stdin
)
```

`set -euo pipefail` は途中のエラーや変数の未設定で停止するための指定。最初の検査で止まると出力が空の場合がある。その場合は手順1のSSH接続、APIの宛先、登録済みノード名を再確認する。

**期待結果** は `This node has joined the cluster` とトークンの削除表示。参加後の認証にはkubeletの証明書を使う。
失敗時は端末Aで `kubectl get nodes`、端末Bで `sudo journalctl -u kubelet -b -n 60 --no-pager` を読み、登録がどこまで進んだか確かめる。登録済みでjoinを重ねると、既存の設定ファイルやポートが事前検査で引っかかる。

### 5. 参加とネットワークを確かめる

**端末A・物理ホスト** で実行する。

```bash
kubectl wait --for=condition=Ready node/worker-2 --timeout=180s
kubectl label node worker-2 node-role.kubernetes.io/worker=
kubectl get nodes -o wide
kubectl get node worker-2 --show-labels
kubectl describe node worker-2 | grep -E 'Taints:|amd.com/gpu'
kubectl get pods -A -o wide --field-selector spec.nodeName=worker-2
```

`wait` は指定した条件まで待つ。`label` は一覧のROLES欄にworkerと表示するための目印。
`--field-selector` は配置済みPodをノード名で絞り込む。

```text
NAME       STATUS   ROLES
cp-1       Ready    control-plane
worker-1   Ready    worker
worker-2   Ready    worker

Taints:  gpu-lab=true:NoSchedule
```

**進む条件** は3台Ready、`kubernetes.io/hostname=worker-2`、専用taint、Worker-2上のFlannelとkube-proxyが両方 `1/1 Running`。
既存DaemonSetが新しいノードにもネットワーク用Podを作る。参加直後の `NotReady` が続く場合は端末Aで `kubectl describe node worker-2` のConditionsとEventsを読む。

ここで `amd.com/gpu` がまだ出ていないことを観察する。ゲストのPyTorchが使える段階から、次にKubernetesがGPUを数えられる段階へ進む。

## GPUをPodへ割り当てる

この節は **端末A・物理ホスト** のリポジトリ直下で実行する。次の3回、同じノードを観察する。

| 観察時点 | Capacity | Allocatable | GPUの要求済み数 |
|---|---:|---:|---:|
| join直後 | 項目なし | 項目なし | 0 |
| プラグインがGPUを登録した後 | 1 | 1 | 0 |
| 推論Podを配置した後 | 1 | 1 | 1 |

### 6. Device Pluginで1台を登録する

```bash
kubectl get ds -A
kubectl describe node worker-2 | grep -E 'Taints:|amd.com/gpu'
cat infra/gpu-lab/device-plugin.yaml
```

`ds` はDaemonSetの略で、条件に一致する各ノードにPodを1つずつ配置する。検証開始時の一覧はFlannelとkube-proxy。
既存のAMDプラグインがあれば次の作成を省き、登録状況を確認する。

[Device Pluginの定義](../../infra/gpu-lab/device-plugin.yaml) で、次の3点を探す。

- `nodeSelector` はamd64かつホスト名がworker-2のノードを選ぶ。ノード名の表示とラベルの値を手順5で照合する理由がここにある。
- `tolerations` で `gpu-lab=true:NoSchedule` が付いたノードへの配置を許可する。配置先の指定はnodeSelectorが担う。
- `privileged: true` と `hostPath` でWorker-2の `/sys` と `/var/lib/kubelet/device-plugins` にアクセスし、検出したGPUをkubeletに登録する。特権を持つプラグインなので、イメージのdigestと配置先を確認する。

まずAPIサーバーに定義を検査させ、成功したら作成する。`--dry-run=server` は結果を保存しない。`-f` は読み込むファイルを指定する。

```bash
kubectl create --dry-run=server -f infra/gpu-lab/device-plugin.yaml
kubectl create -f infra/gpu-lab/device-plugin.yaml
kubectl -n kube-system rollout status ds/amdgpu-device-plugin-daemonset --timeout=180s
kubectl -n kube-system get ds amdgpu-device-plugin-daemonset
kubectl -n kube-system get pods -l name=amdgpu-dp-ds -o wide
```

**期待結果** は `successfully rolled out`。DaemonSetのDESIRED・CURRENT・READYはすべて1。ラベルで絞ったPodはworker-2上に1つだけで、状態は `1/1 Running`。

```bash
kubectl get nodes -o 'custom-columns=NAME:.metadata.name,CAPACITY:.status.capacity.amd\.com/gpu,ALLOCATABLE:.status.allocatable.amd\.com/gpu'
```

このコマンドはNodeの状態から指定した列だけを取り出す。`amd.com` のドットはキーの一部なのでバックスラッシュでエスケープする。

```text
NAME       CAPACITY   ALLOCATABLE
cp-1       <none>     <none>
worker-1   <none>     <none>
worker-2   1          1
```

**ここでいったん止まる。** DaemonSetがReadyになってからkubeletが登録数をAPIに反映するまで時間差がある。上のコマンドを少し待って再実行し、両方1を確認する。空のままなら次のPod作成を保留し、[切り分け表](#症状から確認する場所を選ぶ) のGPU登録の行を読む。

### 7. 推論PodからGPUを確認する

#### 配置条件を読む

```bash
cat infra/gpu-lab/inference.yaml
kubectl -n default get pod rx7800 --ignore-not-found -o name
kubectl describe node worker-2 | grep -A 12 'Allocated resources'
```

同名Podがあれば作成を省いて状態を確認する。[推論Podの定義](../../infra/gpu-lab/inference.yaml) の次の項目を読み、配置先と必要な台数を予想する。

| 項目 | このPodでの効果 |
|---|---|
| `nodeSelector` | ホスト名ラベルがworker-2のノードに絞る |
| `tolerations` | GPU実習用のtaintを許容する。これだけではGPUは割り当たらない |
| `resources.limits.amd.com/gpu: "1"` | GPUを1台要求する。GPUのような拡張リソースではlimitsだけ書くと同じ値がrequestsにも入る |
| `/dev/shm` | vLLMがプロセス間で使える共有メモリ。上限2 GiBのメモリ上のemptyDir |
| `sleep infinity` | 手動でコマンドを試せるようコンテナを待機させる。vLLMの起動は次節で行う |

#### 作成し、スケジューラの判断を追う

```bash
kubectl create --dry-run=server -f infra/gpu-lab/inference.yaml
kubectl create -f infra/gpu-lab/inference.yaml
kubectl -n default get pod rx7800 -o wide
kubectl -n default describe pod rx7800
```

`describe` 末尾のEventsは次のように読む。初回のイメージは圧縮状態で約9.5 GBある。

| 表示 | 何が起きているか |
|---|---|
| Pending、NODEが空 | スケジューラが配置先を選んでいる。FailedSchedulingが続いたらイベントの理由を読む |
| Scheduled、NODEがworker-2 | 配置先が決定した。以降はWorker-2側でイメージ取得やネットワーク設定が進む |
| ContainerCreating、Pulling | コンテナの準備中。検証時は初回に数分かかった |
| Pulled → Created → Started | イメージの取得、コンテナ作成、起動まで進んだ |

```bash
kubectl -n default wait --for=condition=Ready pod/rx7800 --timeout=20m
kubectl -n default get pod rx7800 -o wide
```

```text
pod/rx7800 condition met
NAME     READY   STATUS    RESTARTS   AGE   IP           NODE
rx7800   1/1     Running   0          ...   10.244.2.3   worker-2
```

IPと経過時間は変わる。タイムアウトしてもPodは残る。もう一度 `describe` で最後のイベントを確認する。
初回のFlannelの `subnet.env` 生成待ちやGPU登録待ちは、後続の成功イベントが出れば解消済み。

#### 割当とデバイスの両方を確認する

```bash
kubectl -n default get pod rx7800 -o jsonpath='{.spec.containers[0].resources}{"\n"}'
kubectl describe node worker-2 | grep -A 12 'Allocated resources'
kubectl -n default exec rx7800 -- ls -l /dev/kfd /dev/dri
kubectl -n default exec rx7800 -- rocminfo | grep -E 'gfx1101|7800'
```

1. Podの `requests` と `limits` にそれぞれ `amd.com/gpu` が1と出る。
2. Nodeの `Allocated resources` で `amd.com/gpu` のRequestsとLimitsが1になる。手順6のAllocatableはノードがPod向けに提供できる総数で、割当後も1と表示される。今回は1台を要求済みなので追加で割り当てられる台数は0。
3. `kubectl exec` の `--` 以降はコンテナで実行する。`/dev/kfd` と `renderD128` などのrenderデバイスが見え、`rocminfo` に `gfx1101` と `AMD Radeon RX 7800 XT` が出れば、PodからGPUを認識できた。

**ここまででGPU割り当ての実習は完了。** 休憩する場合はPodを残して、再開時に `kubectl -n default get pod rx7800 -o wide` で確認する。待機中もこのPodがGPUを1台分要求している。

## 対話と計測

物理ホストから3つの端末で同じPodに接続する。端末Aをサーバー用に使い、端末BがWorker-2のSSH内なら `exit` で物理ホストへ戻る。端末Cも物理ホストで開く。各端末で `kubectl -n default get pod rx7800 -o wide` が `1/1 Running`、`worker-2` を示すことを確認する。

### 端末Aでモデルを読み込む

```bash
kubectl -n default exec -it rx7800 -- bash
hostname
```

`-i` は標準入力をつなぎ、`-t` は対話用端末を割り当てる。`root@rx7800:/app#` で `hostname` が `rx7800` なら、操作先は推論コンテナ。
初回はモデル取得に外部通信が必要。すでに指定の版がキャッシュにある場合は `export HF_HUB_OFFLINE=1` を実行できる。

```bash
vllm serve Qwen/Qwen2.5-0.5B-Instruct \
  --revision 7ae557604adf67be50417f59c2c2f167def9a775 \
  --host 127.0.0.1 --port 8000 --dtype float16 \
  --max-model-len 512 --max-num-seqs 1 \
  --gpu-memory-utilization 0.55 --enforce-eager
```

`Application startup complete.` が出るまで待つ。Pod内のループバックで待ち受ける。
PodのRunningだけではAPIの準備完了を判定できない。二重起動は避ける。

| 起動オプション | この実習での意味 |
|---|---|
| `--revision` / `--dtype float16` | 実機で使ったモデルの版を選び、半精度で読み込む |
| `--host 127.0.0.1 --port 8000` | 同じPodの中からだけAPIを呼べるようにする |
| `--max-model-len 512 --max-num-seqs 1` | 入出力の長さと同時に処理する系列数を小さく制限する |
| `--gpu-memory-utilization 0.55` | モデルとKVキャッシュなどに使うGPUメモリの目安を55%にする |
| `--enforce-eager` | グラフキャプチャを使わずに実行する |

### 端末Bで会話する

**物理ホスト** で次を実行する。別のシェルから同じPodのループバックに接続し、APIが返すモデル一覧を読む。

```bash
kubectl -n default exec rx7800 -- curl -fsS http://127.0.0.1:8000/v1/models
```

JSONの `data` 内にモデル名があれば、次のコマンドで対話クライアントを起動する。

```bash
kubectl -n default exec -it rx7800 -- vllm chat --url http://127.0.0.1:8000/v1
```

`>` に短い質問を入力する。履歴と出力を合わせて512トークンなので、長くなったらCtrl+Dで会話を終了して新しいセッションを開く。


**入力例** として「日本の首都はどこですか？ 一言で答えてください」と入力する。回答が表示され、再度 `>` に戻れば1往復成功。続けて「その都市について二文で説明して」と入力し、会話履歴がある場合の応答を観察する。小型モデルなので内容の正確さは別途確認する。

### 端末Cで監視する

**物理ホスト** で次を実行し、端末Bで質問を送る前・回答生成中・回答終了後の3時点を比べる。
`-u` は演算使用率とクロック、`-v` はVRAM、`-p` は電力、`-t` は温度、`-w 1` は1秒間隔。

```bash
kubectl -n default exec -it rx7800 -- amd-smi monitor -u -v -p -t -w 1
```

| 列 | 読み方 |
|---|---|
| TIMESTAMP / GPU / XCP | Unix秒、GPU番号、計算パーティション番号 |
| POWER / PWR_CAP | 消費電力と設定上限（W） |
| GPU_T / MEM_T | チップとメモリの温度（℃） |
| GFX_CLK / GFX% | コアクロック（MHz）と演算エンジン使用率 |
| VRAM_USED / FREE / TOTAL / VRAM% | 使用量・空き・総量（MB）と使用割合 |

実測では待機中もモデルとKVキャッシュ用に約9,372 MBを確保し、計算負荷は0%になった。
サーバー終了後は174 MBに戻った。10秒間隔だと短い生成を見逃しやすい。1秒間隔で消費電力・クロック・使用率の変化を追い、Ctrl+Cで監視を終える。
ゲストのPyTorchとPod内のライブラリは別々に確認する。PodではvLLM 0.36.0で日本語を生成でき、計算問題への誤答もあった。

### 推論を止めてGPUを解放する

1. 端末BでCtrl+Dを押し、質問の入力を終了する。監視でVRAMが確保されたままか観察する。
2. 端末AのvLLMをCtrl+Cで止め、終了ログとシェルの復帰を確認する。`exit` でコンテナから抜ける。
3. 端末CでVRAMの減少を確認し、Ctrl+Cで監視を終える。

この時点でもPodがGPUを要求している。**割り当ても解放したい場合だけ**、物理ホストのリポジトリ直下で次を実行する。Pod内で作成したファイルやモデルキャッシュも消える。

```bash
kubectl -n default delete pod rx7800
kubectl describe node worker-2 | grep -A 12 'Allocated resources'
kubectl get nodes
```

GPU要求が0に戻り、3台Readyなら、[手順7](#7-推論podからgpuを確認する) から再実習できる。ノードの参加やプラグインの導入を繰り返す必要はない。

### 症状から確認する場所を選ぶ

下表のkubectlは物理ホスト、sudo付きのゲスト操作はWorker-2で行う。

| 症状 | 確認コマンドと判断 |
|---|---|
| Worker-2がNotReady | Worker-2で `sudo journalctl -u kubelet -b -n 60`、ホストで `kubectl get pods -A -o wide`。Flannelとkube-proxyの配置を確認する |
| GPU登録が0、または表示されない | `kubectl -n kube-system logs ds/amdgpu-device-plugin-daemonset --tail=50`。Worker-2の /dev/kfd とrenderデバイス、ノード名とtaintを照合する |
| PodがPending | `kubectl -n default describe pod rx7800` のEventsを読む。Insufficientなら他Podの割当、taintの警告ならtolerationsを確認する |
| Pod内でGPUを使えない | `kubectl -n default exec rx7800 -- ls -l /dev/kfd /dev/dri`。ゲストのrocminfo結果と比べてVM側とPod側を切り分ける |
| ImagePullBackOff | `kubectl -n default describe pod rx7800` のEventsでDNS、レジストリ応答、容量不足のどれかを調べる。ゲストの `df -h /` と `sudo journalctl -u containerd -b -n 40 --no-pager` も確認する |
| チャットが接続失敗 | 端末Aの起動ログを確認し、`kubectl -n default exec rx7800 -- curl -fsS http://127.0.0.1:8000/v1/models` でモデル名を確認する |

## 参加前に戻す

ここからはノード自体を離脱させる作業。GPUの割り当てをもう一度試す場合は [Podだけを削除する手順](#推論を止めてgpuを解放する) で止める。

利用者の実習が終わり、復元の指示を受けた時だけ実施する。対象はこの実習で作成したリソースに限る。
事前のPod、Service、DaemonSet一覧と照合する。ほかの利用者のPodや永続データがあれば作業を中止する。

物理ホストで実行する。端末Aのサーバーを停止し、対象と配置を確認してから削除する。

```bash
kubectl get pods -A -o wide --field-selector spec.nodeName=worker-2
kubectl get pod -n default rx7800 -o wide --ignore-not-found
kubectl get ds -n kube-system amdgpu-device-plugin-daemonset -o wide
```

対象が一致したら、cordonで新規配置を止め、推論Pod、プラグインの順に削除する。

```bash
kubectl cordon worker-2
kubectl delete --ignore-not-found -f infra/gpu-lab/inference.yaml
kubectl delete -f infra/gpu-lab/device-plugin.yaml
kubectl -n kube-system wait --for=delete pod -l name=amdgpu-dp-ds --timeout=120s
kubectl drain worker-2 --ignore-daemonsets --timeout=180s
```

DaemonSetの削除直後は所属Podが終了処理中のことがある。drainで所有元が見つからないと出たら、上記のPodが消えたことを確認してdrainを再試行する。

drain成功後、Worker-2ゲストで `sudo kubeadm reset` の対象を確認して実行し、`sudo poweroff` で通常停止する。
物理ホストで `virsh -c qemu:///system domstate Worker-2` が停止を示し、VFIOとPCIの確認が通ってから続ける。

```bash
kubectl delete node worker-2
kubectl get nodes
kubectl get pods,svc,ds -A -o wide
export LIBVIRT_DEFAULT_URI=qemu:///system
virsh domblklist Worker-2
virsh snapshot-list Worker-2
virsh vol-list images
ls -l ~/Worker-2-hwe-*.xml
```

2台Readyと既存アプリの稼働を照合する。子ディスクを破棄すると参加後の変更とモデルキャッシュは失われる。
今回作成した使い捨ての子だけが対象。VMが停止し、スナップショット、ほかのVMの参照、さらに子となるディスクがないことを確認する。
既存の実習環境では物理ホストの検証ディレクトリの `stage4/hwe.xml` が参加前の保存定義。再構築した場合は実習前に保存したXMLを選ぶ。

```bash
read -rp '参加前のXMLの絶対パス: ' saved_xml
virsh define --validate "$saved_xml"
virsh domblklist Worker-2
```

vdaが `Worker-2-hwe.qcow2` になったら、親ディスクを停止したまま保持する。
実習用ディスクの削除は別作業とする。今回の実習は `Worker-2-hands-on.qcow2`、以前の検証は `Worker-2-k8s.qcow2` を使った。
削除を検討する際は、復元前の `virsh domblklist Worker-2` の記録を照合し、ほかのVMと差分チェーンから参照されていないことを確認する。

```bash
virsh vol-list images
virsh list --all
```

`Worker-2.qcow2`、`Worker-2-hwe.qcow2` とISOは次回も使う。CP-1とWorker-1は実習の開始時点で起動していたので、両方のReadyと既存アプリの稼働を最後に確認する。
