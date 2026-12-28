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
export LIBVIRT_DEFAULT_URI=qemu:///system  # 物理ホストのシステム用libvirtに接続する
virsh list --all  # 停止中も含めてVMの名前と状態を確認する
virsh net-dumpxml default  # NATネットワークのアドレス範囲とDHCP予約を読む
virsh pool-info images  # ディスク保存先の稼働状態と空き容量を確認する
lspci -nnk -s 03:00  # 外付けGPUと音声のPCI IDと使用中のドライバーを調べる
lspci -nnk -s 0e:00.0  # 内蔵GPUをどのドライバーが使っているか確認する
ls -l /sys/bus/pci/devices/0000:03:00.{0,1}/iommu_group/devices/  # GPUと音声の各IOMMUグループに属する機器を列挙する
ls -l /dev/dri/by-path/  # PCIアドレスと描画デバイスの対応を調べる
grep -H enabled /sys/class/drm/card*-*/enabled  # 現在有効な映像出力を探す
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
kver=$(uname -r)  # 更新対象のカーネル版を変数に入れる
backup=$(sudo mktemp -d /var/backups/worker2-vfio.XXXXXXXX)  # バックアップ用に重複しないディレクトリを作る
echo "$backup"  # 復旧時に使う保存先を表示する
sudo cp -a /etc/initramfs-tools/modules "/boot/initrd.img-$kver" "$backup/"  # 現在のモジュール設定と起動イメージを属性ごと退避する
sudoedit /etc/initramfs-tools/modules  # 起動時にVFIOが確保するPCI IDを編集する
sudo update-initramfs -u -k "$kver"  # 編集した設定で対象カーネルの起動イメージを再生成する
lsinitramfs "/boot/initrd.img-$kver" | grep -E 'vfio[-_]pci|conf/modules'  # VFIOのモジュールと設定ファイルがイメージに入ったか調べる
```

バックアップ先を控える。更新エラー時は電源操作を見合わせ、退避した同じ版のmodulesとinitrdを復元する。
正常時は作業保存と電源操作の合意後に通常シャットダウンし、電源を入れる。
起動不能時はGRUBの詳細オプションから更新前のカーネルを選ぶ。共通設定は今後のinitrd再生成にも反映される。

### 起動前と通常停止後の確認

ホストの起動後とWorker-2の停止後に実行する。ゲスト使用中のPCI設定空間へのアクセスは避ける。

```bash
lspci -nnk -s 03:00  # 外付けGPUと音声のPCI IDと使用中のドライバーを調べる
cat /sys/module/vfio_pci/parameters/disable_idle_d3  # VFIOの待機時省電力を抑制する設定が有効か確認する
cat /sys/bus/pci/devices/0000:03:00.{0,1}/power_state  # GPUと音声が通電状態D0か確認する
cat /sys/bus/pci/devices/0000:03:00.{0,1}/power/runtime_status  # 両機能のランタイム電源状態を確認する
ls -l /dev/vfio/  # QEMUが利用するVFIOのデバイスファイルを確認する
sudo setpci -s 03:00.0 0.l  # GPUのPCI設定領域からデバイスIDとベンダーIDを読む
sudo setpci -s 03:00.1 0.l  # 音声機能のPCI応答も同様に確認する
journalctl -b -k --no-pager | grep -Ei 'vfio|03:00|amdgpu|IOMMU|Oops:|BUG:'  # 今回の起動ログからGPUやIOMMUの異常を探す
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
virsh vol-list images  # 同名ディスクやISOがすでに存在しないか確認する
virsh net-dhcp-leases default  # DHCPが貸し出しているIPとMACを調べる
work=$(mktemp -d)  # ダウンロードと設定生成に使う一時ディレクトリを作る
base=https://cloud-images.ubuntu.com/noble/current  # Ubuntuのクラウドイメージ配布元を変数に入れる
img=noble-server-cloudimg-amd64.img  # 取得するamd64用イメージの名前を指定する
curl -fSL "$base/$img" -o "$work/$img"  # OSイメージを一時ディレクトリにダウンロードする
curl -fSL "$base/SHA256SUMS" -o "$work/SHA256SUMS"  # 配布元のチェックサム一覧を取得する
(cd "$work" && grep -F "$img" SHA256SUMS | sha256sum -c -)  # 対象イメージのSHA256を計算し、配布元の値と照合する
```

対象が `OK` なら続行。配布版は更新される。鍵は自分の公開鍵を使う。

```bash
seed=infra/libvirt/cloud-init/Worker-2  # Worker-2専用の初期設定の場所を指定する
sed "s|SSH_PUBLIC_KEY|$(cut -d' ' -f1,2 ~/.ssh/id_ed25519.pub)|" "$seed/user-data.yaml.example" > "$work/user-data"  # 公開鍵の種類と鍵本体をひな形に差し込む
cloud-localds "$work/Worker-2.iso" "$work/user-data" "$seed/meta-data.yaml"  # 初回起動で読むcloud-init用のISOを生成する
qemu-img resize -f qcow2 "$work/$img" 68G  # ローカルのOSイメージの仮想容量を68 GiBに広げる
virsh vol-create-as images Worker-2.qcow2 68G --format qcow2  # OS用のqcow2ボリュームを作る
virsh vol-upload --pool images Worker-2.qcow2 "$work/$img"  # 作成したボリュームにOSイメージを転送する
virsh vol-create-as images Worker-2.iso "$(stat -c%s "$work/Worker-2.iso")" --format raw  # ISOの実サイズと同じ容量のボリュームを用意する
virsh vol-upload --pool images Worker-2.iso "$work/Worker-2.iso"  # 設定ISOをlibvirtのプールへ転送する
sed -e 's/Worker-2-k8s.qcow2/Worker-2.qcow2/' -e 's/14336/18432/' infra/libvirt/domains/Worker-2.xml > "$work/base.xml"  # 初回用にベースディスクと18 GiBのメモリを指定したXMLを作る
virsh define --validate "$work/base.xml"  # XMLを検証してWorker-2の永続定義を登録する
virsh start Worker-2  # Worker-2を起動して初期設定を開始する
virsh domifaddr Worker-2  # ゲストへ接続するために割り当てられたIPを確認する
```

DHCPのIPv4を使い `ssh -i ~/.ssh/id_ed25519 ubuntu@<IPv4>` で入る。初回はホスト鍵を照合する。
ゲストで次を実施。検証時は初期カーネル6.8系で追加モジュールを導入した。

```bash
cloud-init status --wait  # cloud-initの初回設定が終わるまで待つ
sudo apt-get update  # パッケージの一覧を更新する
sudo apt-get install linux-firmware rocminfo pciutils python3-venv  # GPUのファームウェアと認識確認、Python環境に必要なツールを入れる
# 初期カーネルでamdgpuが見つからない場合のみ追加する
modinfo amdgpu >/dev/null || sudo apt-get install linux-modules-extra-$(uname -r)  # amdgpuが見つからなければ実行中のカーネル用の追加モジュールを入れる
sudo usermod -aG render,video ubuntu  # ubuntuユーザーにGPUデバイスへのアクセス権を付ける
echo 'GRUB_CMDLINE_LINUX_DEFAULT="$GRUB_CMDLINE_LINUX_DEFAULT amdgpu.runpm=0"' | sudo tee /etc/default/grub.d/99-gpu-lab.cfg  # ゲスト側でGPUの実行時電源管理を無効にする起動設定を保存する
sudo update-grub  # 次回起動時に反映されるようGRUBの設定を再生成する
sudo poweroff  # ディスクを切り替えるためゲストを通常停止する
```

ホストで `virsh domstate Worker-2` が停止を示し、VFIO・PCIの確認が通ったら次の差分を作る。
各段階で親を保存する。子がある間は親への書き込みや親の直接起動を避ける。

```bash
virsh vol-create-as images Worker-2-hwe.qcow2 68G --format qcow2 --backing-vol Worker-2.qcow2 --backing-vol-format qcow2  # ベースを親にしてカーネル更新の差分だけを保存するディスクを作る
sed 's/Worker-2.qcow2/Worker-2-hwe.qcow2/' "$work/base.xml" > "$work/hwe.xml"  # 起動ディスクをHWE用の差分に変更したXMLを作る
virsh define --validate "$work/hwe.xml"  # 検証したXMLで次回のVM起動設定を更新する
virsh start Worker-2  # HWE用ディスクでWorker-2を起動する
```

ゲストでHWEカーネルを導入する。旧ゲストでの失敗を再現せずに進められるよう、ここでは先に更新する。

```bash
sudo apt-get update  # パッケージの一覧を更新する
sudo apt-get install --no-install-recommends linux-image-generic-hwe-24.04  # 新しいカーネルと依存モジュールを導入する
sudo poweroff  # 新しいカーネルで起動し直すためゲストを通常停止する
```

ホストで停止とPCI応答を確認後、`virsh start Worker-2` を実行する。

## ゲストで行列演算を確認する

Worker-2のubuntuユーザーで実行する。

```bash
uname -r  # 現在起動しているゲストのカーネル版を表示する
sudo cat /sys/module/amdgpu/parameters/runpm  # amdgpuの実行時電源管理が無効か確認する
ls -l /dev/kfd /dev/dri/renderD*  # GPU計算用デバイスの有無とアクセス権を調べる
rocminfo | grep -E 'gfx1101|7800'  # ROCmが認識したGPUのアーキテクチャと製品名を抜き出す
python3 -m venv ~/gpu  # GPU検証用のPython仮想環境を作る
~/gpu/bin/pip install --no-cache-dir numpy  # 仮想環境に配列計算用のNumPyを入れる
~/gpu/bin/pip install --no-cache-dir --index-url https://download.pytorch.org/whl/rocm7.1 torch==2.10.0+rocm7.1  # 検証に使ったROCm対応版PyTorchを仮想環境に入れる
~/gpu/bin/python  # GPU用の仮想環境でPythonの対話モードを開く
```

Pythonで次を入力する。PyTorchのROCm版でもデバイス名に `cuda` を使う。

```python
import torch  # 行列演算に使うPyTorchを読み込む
assert torch.version.hip and torch.cuda.is_available()  # ROCm対応版でGPUが使用可能か確認する
a = torch.arange(1024, dtype=torch.float32, device="cuda").reshape(32, 32)  # 0から1023までをGPU上で32行32列に並べる
b = torch.eye(32, device="cuda") * 3  # 対角要素だけが3の行列をGPU上に作る
y = a @ b  # 2つの行列をGPUで掛け合わせる
torch.cuda.synchronize()  # GPU側の計算が終わるまで待つ
assert y.is_cuda and torch.equal(y.cpu(), torch.arange(1024).reshape(32, 32) * 3)  # GPUで計算した全要素をCPU側の期待値と照合する
print(y.device, y.sum().item())  # 計算に使ったデバイス名と全要素の合計を表示する
exit()  # Pythonを終了してゲストのシェルに戻る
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
export LIBVIRT_DEFAULT_URI=qemu:///system  # 物理ホストのシステム用libvirtに接続する
virsh list --all  # 停止中も含めてVMの名前と状態を確認する
virsh domblklist Worker-2  # Worker-2が現在参照するディスクとISOを確認する
virsh vol-list images  # 同名ディスクやISOがすでに存在しないか確認する
virsh dumpxml --inactive Worker-2 > "$HOME/Worker-2-hwe-$(date +%s).xml"  # 次回の復元に使う停止時のVM定義を時刻付きで保存する
df -h /var/lib/libvirt  # 差分ディスクとイメージを置く物理ストレージの空きを確認する
free -h  # VMを3台同時に起動できるメモリの余裕を確認する
```

```bash
virsh vol-create-as images Worker-2-k8s.qcow2 100G --format qcow2 --backing-vol Worker-2-hwe.qcow2 --backing-vol-format qcow2  # 参加前のディスクを親にして実習用の差分ディスクを作る
virsh define --validate infra/libvirt/domains/Worker-2.xml  # リポジトリの実習用XMLを検証し、Worker-2に登録する
virsh domblklist Worker-2  # vdaが実習用の差分ディスクに切り替わったか確認する
```

vdaが `Worker-2-k8s.qcow2` と出たら、停止中のVMだけを順に起動する。
初回のコンテナイメージは圧縮時約9.5 GB。展開時は親と差分を含めた物理ホストの空き容量にも注意する。

```bash
virsh start CP-1  # 既存クラスタのコントロールプレーンを起動する
virsh start Worker-1  # 既存アプリを載せたワーカーを起動する
virsh start Worker-2  # GPU付きの実習用VMを起動する
virsh domifaddr Worker-2  # ゲストへ接続するために割り当てられたIPを確認する
```

ゲストで `df -h /` を確認する。検証時は初回起動時の自動拡張で約96 GiBになった。68 GiBのままなら `lsblk` と `findmnt /` で対象を確認し、ルートがext4の /dev/vda1 の場合のみ `sudo growpart /dev/vda 1` と `sudo resize2fs /dev/vda1` を順に実行する。

## 既存CP-1に参加する

各コマンドの末尾の `#` から右が説明。複数行にまたがるコマンドは最後の行までまとめて実行する。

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
cd ~/projects/recipe-platform  # 実習用の定義ファイルを相対パスで参照できる場所へ移動する
kubectl config current-context  # kubectlが使用中の接続設定名を表示する
kubectl cluster-info  # Kubernetes APIの接続先が既存のCP-1か確認する
kubectl get nodes -o wide  # 参加前のノード名、状態、IP、Kubernetesの版を確認する
kubectl get pods -A -o wide  # 全NamespaceのPodの稼働状態と配置先を記録する
virsh -c qemu:///system domifaddr Worker-2  # 物理ホストからWorker-2のDHCPアドレスを調べる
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
read -rp 'Worker-2 IPv4: ' addr  # Worker-2のIPv4を入力し、変数に保存する
worker="ubuntu@$addr"  # SSH用にゲストのユーザー名とIPを組み合わせる
worker_key="$HOME/.ssh/recipe-k8s"  # Worker-2へのログインに使う秘密鍵のパスを指定する
known="$HOME/projects/worker2-gpu-passthrough-lab/stage4/known"  # Worker-2のホスト鍵を照合するファイルの場所を指定する
read -rp 'CP-1 SSH user: ' cp_user  # CP-1へSSH接続するときのユーザー名を入力する
cp_host="${cp_user}@192.168.122.10"  # トークンを発行するCP-1のSSH接続先を組み立てる
command -v envsubst  # YAMLの変数を展開するコマンドが使えるか調べる
ssh "$cp_host" 'hostname; sudo -n kubeadm version -o short'  # CP-1のホスト名と管理者権限で実行できるkubeadmの版を確認する
ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" 'hostname; sudo -n true'  # Worker-2のホスト名とパスワードなしでのsudo実行を確認する
```

入力例はWorker-2のIPv4が `192.168.122.242`、CP-1のSSHユーザーはホストと同じなら `whoami` の結果を使う。`envsubst` は後でYAMLの変数を展開する。見つからなければホストで `sudo apt-get install gettext-base` を実行する。
順に `/usr/bin/envsubst`、`cp-1`、`v1.37.3`、`worker-2` が出ること。`sudo -n` はパスワード入力が必要ならエラーで止まる。ホスト鍵が一致しない場合はVMのコンソールから `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` で照合する。

**端末B・物理ホスト** からWorker-2に接続する。IPが異なるときは読み替える。

```bash
ssh -i ~/.ssh/recipe-k8s -o UserKnownHostsFile=~/projects/worker2-gpu-passthrough-lab/stage4/known -o StrictHostKeyChecking=yes ubuntu@192.168.122.242  # 実習用の鍵でWorker-2にSSH接続する
```

**端末B・Worker-2** で開始状態を確認する。

```bash
hostname  # 操作対象がworker-2か確認する
uname -r  # 現在起動しているゲストのカーネル版を表示する
df -h /  # コンテナイメージの展開に使えるルート領域の空きを確認する
swapon --show  # 有効なswapを一覧表示する。空なら無効
ls -l /dev/kfd /dev/dri/renderD*  # GPU計算用デバイスの有無とアクセス権を調べる
command -v containerd kubeadm kubelet kubectl  # 導入済みのランタイムとKubernetesツールのパスを調べる
```

`worker-2`、検証時のカーネルは `7.0.0-56-generic`、ルートは約96 GiB、GPU用のデバイスが2種類見える。
今回の差分ディスクではswapも4つのコマンドのパスも空だった。swapが有効なら [OS設定](kubeadm-k8s-deploy.md#3-ノード前提準備) で無効化して再確認する。
既にcontainerdやkubeadmがある場合は、各節の確認コマンドから始める。

### 2. Worker-2の通信とコンテナ実行環境を準備する

この節と次節は **端末B・Worker-2だけ** で行う。

#### Podの通信に必要な設定

```bash
sudo modprobe overlay  # コンテナのファイル層を重ねるカーネル機能を読み込む
sudo modprobe br_netfilter  # ブリッジを通る通信をフィルタ処理へ渡せるようにする
printf '%s\n' overlay br_netfilter | sudo tee /etc/modules-load.d/gpu-lab.conf  # 再起動後も両モジュールを読み込むようファイルに保存する
```

`overlay` はコンテナのイメージ層と書き込み層を重ねる。`br_netfilter` はブリッジを流れるパケットをフィルタ処理に渡す。
`modprobe` は今回の起動に反映し、`tee` は次回起動用のファイルにも書く。末尾にモジュール名が2行出る。

```bash
printf '%s\n' net.ipv4.ip_forward=1 net.bridge.bridge-nf-call-iptables=1 |
  sudo tee /etc/sysctl.d/99-gpu-lab.conf  # 2つの設定を再起動後も読み込むファイルに書き込む
sudo sysctl -p /etc/sysctl.d/99-gpu-lab.conf  # 保存した設定を起動中のカーネルに適用する
sysctl net.ipv4.ip_forward net.bridge.bridge-nf-call-iptables  # 2つの設定の現在値がともに1か読み取る
```

`-p` で今回のファイルを読み込み、最後にカーネルの現在値を読む。両方が1であれば、IPv4の転送とブリッジ上のIPv4パケットに対するiptables処理が有効。

```text
net.ipv4.ip_forward = 1
net.bridge.bridge-nf-call-iptables = 1
```

#### containerdを導入する

kubeletはCRIというインターフェースを通じてcontainerdにコンテナの作成を頼む。ここで確認するのはゲスト側のランタイム。GPU用のvLLMイメージは後でPod作成時に取得する。

```bash
sudo apt-get update  # パッケージの一覧を更新する
sudo apt-get install -y containerd gpg conntrack  # コンテナ実行環境、署名鍵の処理、通信状態の追跡に使うツールを入れる
containerd --version  # 既存ノードと比較するためcontainerdの版を表示する
sudo ls -la /etc/containerd/  # 初期設定を作る前に既存の設定ファイルを確認する
```

検証時はcontainerd 2.2.1。`gpg` は次節でAPTの署名鍵を処理し、`conntrack` はネットワークの接続状態を扱う。次の `tee` は設定ファイルを作成するので、既に設定がある場合は内容を確認して上書きを避ける。

```bash
sudo mkdir -p /etc/containerd  # 設定の保存先がなければ作成する
containerd config default | sudo tee /etc/containerd/config.toml > /dev/null  # containerdの初期設定を生成して保存する
grep -n SystemdCgroup /etc/containerd/config.toml  # cgroupの管理方式を決める行を行番号付きで探す
```

`SystemdCgroup = false` があれば、次のコマンドでkubeletと同じsystemdにリソース管理をそろえる。すでにtrueなら編集を省く。項目自体がなければcontainerdの版と設定形式を確認する。

```bash
sudo sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml  # containerdがkubeletと同じsystemdを使うよう変更する
sudo systemctl enable --now containerd  # OS起動時にcontainerdを自動起動し、今も起動する
sudo systemctl restart containerd  # 設定ファイルを読み直してcontainerdを再起動する
systemctl is-active containerd  # containerdが稼働中ならactiveと表示する
sudo containerd config dump | grep SystemdCgroup  # containerdが読み込む設定でSystemdCgroupがtrueか確認する
```

**期待結果** は `active` と `SystemdCgroup = true`。起動できなければ `sudo journalctl -u containerd -b -n 50 --no-pager` で設定の読み込みエラーを確認する。

### 3. CP-1と同じ版のKubernetesツールを入れる

**端末B・Worker-2** で実行する。端末Aで確認したCP-1が `v1.37.3` のときの例。別の版であればリポジトリのマイナー版とパッケージの版を合わせる。

```bash
repo=https://pkgs.k8s.io/core:/stable:/v1.37/deb/  # CP-1と同じマイナー版のパッケージ配布元を指定する
sudo install -d -m 0755 /etc/apt/keyrings  # APTの署名検証用の鍵を置くディレクトリを作る
curl -fsSL "${repo}Release.key" | sudo gpg --dearmor -o /etc/apt/keyrings/gpu-lab.gpg  # 配布元の署名検証用公開鍵を取得し、APT用の形式で保存する
echo "deb [signed-by=/etc/apt/keyrings/gpu-lab.gpg] $repo /" |
  sudo tee /etc/apt/sources.list.d/gpu-lab.list  # Kubernetesの配布元をAPTの設定ファイルに保存する
sudo apt-get update  # 追加したKubernetesリポジトリからパッケージ一覧を取得する
apt-cache madison kubeadm kubelet kubectl  # 3つのツールで選べる版を一覧表示する
```

`signed-by` でこのリポジトリの検証に使う鍵を指定する。3つすべての一覧に `1.37.3-1.1` があることを確認する。パッケージの末尾の `-1.1` は配布用の版番号。

```bash
ver=1.37.3-1.1  # 導入するパッケージの版を変数にまとめる
sudo apt-get install -y kubeadm="$ver" kubelet="$ver" kubectl="$ver"  # 参加用、ノード管理用、API操作用の3ツールを同じ版で入れる
sudo apt-mark hold kubeadm kubelet kubectl  # 通常のAPT更新で3ツールの版が変わらないよう固定する
sudo systemctl enable kubelet  # OS起動時にkubeletが自動で立ち上がるようにする
kubeadm version -o short  # クラスタ参加に使うkubeadmの版を確認する
kubelet --version  # Podを管理するkubeletの版を確認する
kubectl version --client  # ローカルのkubectlクライアントの版だけを確認する
sudo crictl --runtime-endpoint unix:///run/containerd/containerd.sock info | grep SystemdCgroup  # kubeletが使うソケット経由で、ランタイムのcgroup設定を確認する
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
pwd  # テンプレートを読み込めるリポジトリ直下にいるか確認する
cat infra/gpu-lab/join.yaml.template  # 参加先、認証情報の差し込み位置、ノード名、taintを読む
kubectl get node worker-2 --ignore-not-found -o name  # Worker-2が登録済みなら名前を表示する。未登録なら空になる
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
  ssh "$cp_host" sudo -n kubeadm config validate --config /dev/stdin  # SSH経由でCP-1に設定の書式を検査させる
```

**期待結果** は `ok`。この検査ではノード登録は発生しない。認証とネットワーク疎通の結果は次のjoinで確認する。

#### Worker-2を登録する

次のブロックは **括弧を含めて一度だけ** 実行する。発行から削除までを同じサブシェルで扱い、トークンを端末やGitに残さない。

1. CP-1で10分だけ有効な参加情報を作る。`read` が参加コマンドを分解してトークンとCAハッシュを取り出す。
2. `envsubst` がテンプレートの2変数だけを展開する。パイプとSSHでWorker-2の標準入力へ渡す。
3. Worker-2で `kubeadm join` が証明書を取得し、kubeletを起動する。終了時に `trap` がCP-1で今回発行したトークンを削除する。

```bash
(  # 参加処理専用のシェルを開き、変数の有効範囲を限定する
  set +x  # トークンを含む展開後のコマンドが表示されないようにする
  set -euo pipefail  # コマンドやパイプの失敗、未設定の変数を検出したら処理を止める
  test -r infra/gpu-lab/join.yaml.template  # 参加テンプレートが読み取れることを確認する
  test "$(kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}')" = https://192.168.122.10:6443  # kubectlのAPI接続先がCP-1と一致するか確認する
  test "$(ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" hostname)" = worker-2  # SSH先がworker-2か照合する
  existing=$(kubectl get node worker-2 --ignore-not-found -o name)  # 同じ名前のノードがすでに存在するかAPIに問い合わせる
  test -z "$existing"  # 登録済みの名前が返ってきた場合は二重参加を防いで停止する
  ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" sudo -n kubeadm version -o short  # Worker-2でsudoを使ってkubeadmを実行できるか確認する
  join=$(ssh "$cp_host" sudo -n kubeadm token create --ttl 10m --print-join-command)  # CP-1で有効期限10分の参加情報を発行し、出力を変数に取り込む
  read -r tool action endpoint opt JOIN_TOKEN flag CA_HASH <<< "$join"  # 参加コマンドを空白で分け、トークンとCAハッシュを取り出す
  [[ $JOIN_TOKEN =~ ^[a-z0-9]{6}\.[a-z0-9]{16}$ ]]  # トークンの形式を検査し、想定外の値なら停止する
  trap 'ssh "$cp_host" sudo -n kubeadm token delete "${JOIN_TOKEN%%.*}"' EXIT  # このシェルを抜けるときに今回のトークンをIDで削除する
  [[ $endpoint == 192.168.122.10:6443 && $CA_HASH =~ ^sha256:[a-f0-9]{64}$ ]]  # APIの接続先とCA公開鍵ハッシュの形式を確認する
  export JOIN_TOKEN CA_HASH  # テンプレートに渡す2変数をこのシェル内で公開する
  envsubst '${JOIN_TOKEN} ${CA_HASH}' < infra/gpu-lab/join.yaml.template |
    ssh -i "$worker_key" -o UserKnownHostsFile="$known" -o StrictHostKeyChecking=yes "$worker" sudo -n kubeadm join --config /dev/stdin  # 展開した設定を標準入力で渡し、Worker-2を参加させる
)  # 参加処理用のシェルを閉じ、終了時のトークン削除を実行する
```

`set -euo pipefail` は途中のエラーや変数の未設定で停止するための指定。最初の検査で止まると出力が空の場合がある。その場合は手順1のSSH接続、APIの宛先、登録済みノード名を再確認する。

**期待結果** は `This node has joined the cluster` とトークンの削除表示。参加後の認証にはkubeletの証明書を使う。
失敗時は端末Aで `kubectl get nodes`、端末Bで `sudo journalctl -u kubelet -b -n 60 --no-pager` を読み、登録がどこまで進んだか確かめる。登録済みでjoinを重ねると、既存の設定ファイルやポートが事前検査で引っかかる。

### 5. 参加とネットワークを確かめる

**端末A・物理ホスト** で実行する。

```bash
kubectl wait --for=condition=Ready node/worker-2 --timeout=180s  # Worker-2がReadyになるまで最長3分待つ
kubectl label node worker-2 node-role.kubernetes.io/worker=  # ノード一覧のROLES欄にworkerと表示するためのラベルを付ける
kubectl get nodes -o wide  # 3台の状態とIPを確認する
kubectl get node worker-2 --show-labels  # GPUプラグインの配置先を決めるホスト名ラベルを確認する
kubectl describe node worker-2 | grep -E 'Taints:|amd.com/gpu'  # 専用taintとGPUの登録状況を抜き出す
kubectl get pods -A -o wide --field-selector spec.nodeName=worker-2  # Worker-2に配置されたPodだけを全Namespaceから一覧表示する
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
kubectl get ds -A  # 既存のDaemonSetを調べ、GPUプラグインの重複を防ぐ
kubectl describe node worker-2 | grep -E 'Taints:|amd.com/gpu'  # GPUプラグイン導入前のtaintとGPU登録状況を記録する
cat infra/gpu-lab/device-plugin.yaml  # プラグインの配置先、特権、ゲストからマウントするパスを読む
```

`ds` はDaemonSetの略で、条件に一致する各ノードにPodを1つずつ配置する。検証開始時の一覧はFlannelとkube-proxy。
既存のAMDプラグインがあれば次の作成を省き、登録状況を確認する。

[Device Pluginの定義](../../infra/gpu-lab/device-plugin.yaml) で、次の3点を探す。

- `nodeSelector` はamd64かつホスト名がworker-2のノードを選ぶ。ノード名の表示とラベルの値を手順5で照合する理由がここにある。
- `tolerations` で `gpu-lab=true:NoSchedule` が付いたノードへの配置を許可する。配置先の指定はnodeSelectorが担う。
- `privileged: true` と `hostPath` でWorker-2の `/sys` と `/var/lib/kubelet/device-plugins` にアクセスし、検出したGPUをkubeletに登録する。特権を持つプラグインなので、イメージのdigestと配置先を確認する。

まずAPIサーバーに定義を検査させ、成功したら作成する。`--dry-run=server` は結果を保存しない。`-f` は読み込むファイルを指定する。

```bash
kubectl create --dry-run=server -f infra/gpu-lab/device-plugin.yaml  # プラグインの定義をAPIサーバーで検証し、保存せずに結果を返す
kubectl create -f infra/gpu-lab/device-plugin.yaml  # GPUを検出してkubeletに登録するDaemonSetを作る
kubectl -n kube-system rollout status ds/amdgpu-device-plugin-daemonset --timeout=180s  # 対象ノードへのプラグインの展開完了を最長3分待つ
kubectl -n kube-system get ds amdgpu-device-plugin-daemonset  # プラグインの配置予定数と準備完了数がともに1か確認する
kubectl -n kube-system get pods -l name=amdgpu-dp-ds -o wide  # ラベルを指定してプラグインPodの状態と配置ノードを調べる
```

**期待結果** は `successfully rolled out`。DaemonSetのDESIRED・CURRENT・READYはすべて1。ラベルで絞ったPodはworker-2上に1つだけで、状態は `1/1 Running`。

```bash
kubectl get nodes -o 'custom-columns=NAME:.metadata.name,CAPACITY:.status.capacity.amd\.com/gpu,ALLOCATABLE:.status.allocatable.amd\.com/gpu'  # 全ノードのGPU総数とPodに提供できる総数を並べて表示する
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
cat infra/gpu-lab/inference.yaml  # 推論Podが要求するGPU数と配置先の条件を読む
kubectl -n default get pod rx7800 --ignore-not-found -o name  # 同名の推論Podがすでに存在するか確認する
kubectl describe node worker-2 | grep -A 12 'Allocated resources'  # ノード上で各Podが要求済みのGPU数を確認する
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
kubectl create --dry-run=server -f infra/gpu-lab/inference.yaml  # 推論Podを保存せずにAPIサーバーで定義を検証する
kubectl create -f infra/gpu-lab/inference.yaml  # GPUを1台要求する推論Podを作る
kubectl -n default get pod rx7800 -o wide  # 推論PodのIP、状態、配置先を表示する
kubectl -n default describe pod rx7800  # Eventsを読み、配置先の決定やイメージ取得の進捗を追う
```

`describe` 末尾のEventsは次のように読む。初回のイメージは圧縮状態で約9.5 GBある。

| 表示 | 何が起きているか |
|---|---|
| Pending、NODEが空 | スケジューラが配置先を選んでいる。FailedSchedulingが続いたらイベントの理由を読む |
| Scheduled、NODEがworker-2 | 配置先が決定した。以降はWorker-2側でイメージ取得やネットワーク設定が進む |
| ContainerCreating、Pulling | コンテナの準備中。検証時は初回に数分かかった |
| Pulled → Created → Started | イメージの取得、コンテナ作成、起動まで進んだ |

```bash
kubectl -n default wait --for=condition=Ready pod/rx7800 --timeout=20m  # 推論PodがReadyになるまで最長20分待つ
kubectl -n default get pod rx7800 -o wide  # 準備が終わったPodの配置先がworker-2か確認する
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
kubectl -n default get pod rx7800 -o jsonpath='{.spec.containers[0].resources}{"\n"}'  # コンテナのGPU要求量と上限をAPIから読み出す
kubectl describe node worker-2 | grep -A 12 'Allocated resources'  # 推論Pod配置後のGPU要求数を配置前と比較する
kubectl -n default exec rx7800 -- ls -l /dev/kfd /dev/dri  # Pod内からGPUの計算用デバイスと描画用デバイスが見えるか調べる
kubectl -n default exec rx7800 -- rocminfo | grep -E 'gfx1101|7800'  # Pod内のROCmが認識したGPUの製品名とアーキテクチャを確認する
```

1. Podの `requests` と `limits` にそれぞれ `amd.com/gpu` が1と出る。
2. Nodeの `Allocated resources` で `amd.com/gpu` のRequestsとLimitsが1になる。手順6のAllocatableはノードがPod向けに提供できる総数で、割当後も1と表示される。今回は1台を要求済みなので追加で割り当てられる台数は0。
3. `kubectl exec` の `--` 以降はコンテナで実行する。`/dev/kfd` と `renderD128` などのrenderデバイスが見え、`rocminfo` に `gfx1101` と `AMD Radeon RX 7800 XT` が出れば、PodからGPUを認識できた。

**ここまででGPU割り当ての実習は完了。** 休憩する場合はPodを残して、再開時に `kubectl -n default get pod rx7800 -o wide` で確認する。待機中もこのPodがGPUを1台分要求している。

## 対話と計測

物理ホストから3つの端末で同じPodに接続する。端末Aをサーバー用に使い、端末BがWorker-2のSSH内なら `exit` で物理ホストへ戻る。端末Cも物理ホストで開く。各端末で `kubectl -n default get pod rx7800 -o wide` が `1/1 Running`、`worker-2` を示すことを確認する。

### 端末Aでモデルを読み込む

```bash
kubectl -n default exec -it rx7800 -- bash  # 推論コンテナ内に対話用のBashを開く
hostname  # 操作先が推論Podのrx7800に変わったことを確認する
```

`-i` は標準入力をつなぎ、`-t` は対話用端末を割り当てる。`root@rx7800:/app#` で `hostname` が `rx7800` なら、操作先は推論コンテナ。
初回はモデル取得に外部通信が必要。すでに指定の版がキャッシュにある場合は `export HF_HUB_OFFLINE=1` を実行できる。

```bash
vllm serve Qwen/Qwen2.5-0.5B-Instruct \
  --revision 7ae557604adf67be50417f59c2c2f167def9a775 \
  --host 127.0.0.1 --port 8000 --dtype float16 \
  --max-model-len 512 --max-num-seqs 1 \
  --gpu-memory-utilization 0.55 --enforce-eager  # 同じPod内からチャットできるようにGPUで推論サーバーを起動する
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
kubectl -n default exec rx7800 -- curl -fsS http://127.0.0.1:8000/v1/models  # モデル一覧を取得し、vLLMのAPIが応答するか確認する
```

JSONの `data` 内にモデル名があれば、次のコマンドで対話クライアントを起動する。

```bash
kubectl -n default exec -it rx7800 -- vllm chat --url http://127.0.0.1:8000/v1  # 同じPodのvLLMに接続し、質問を入力できる状態にする
```

`>` に短い質問を入力する。履歴と出力を合わせて512トークンなので、長くなったらCtrl+Dで会話を終了して新しいセッションを開く。


**入力例** として「日本の首都はどこですか？ 一言で答えてください」と入力する。回答が表示され、再度 `>` に戻れば1往復成功。続けて「その都市について二文で説明して」と入力し、会話履歴がある場合の応答を観察する。小型モデルなので内容の正確さは別途確認する。

### 端末Cで監視する

**物理ホスト** で次を実行し、端末Bで質問を送る前・回答生成中・回答終了後の3時点を比べる。
`-u` は演算使用率とクロック、`-v` はVRAM、`-p` は電力、`-t` は温度、`-w 1` は1秒間隔。

```bash
kubectl -n default exec -it rx7800 -- amd-smi monitor -u -v -p -t -w 1  # GPUの負荷、VRAM、電力、温度を1秒間隔で表示する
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
kubectl -n default delete pod rx7800  # GPUを要求している推論Podを削除し、割り当てを解放する
kubectl describe node worker-2 | grep -A 12 'Allocated resources'  # 削除後のGPU要求数が0に戻ったか確認する
kubectl get nodes  # 3台が引き続きReadyか確認する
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
kubectl get pods -A -o wide --field-selector spec.nodeName=worker-2  # 離脱前にWorker-2上の全Podを確認する
kubectl get pod -n default rx7800 -o wide --ignore-not-found  # 今回削除する推論Podの有無と配置先を確認する
kubectl get ds -n kube-system amdgpu-device-plugin-daemonset -o wide  # 専用プラグインの稼働数と配置対象を確認する
```

対象が一致したら、cordonで新規配置を止め、推論Pod、プラグインの順に削除する。

```bash
kubectl cordon worker-2  # Worker-2への新しいPodのスケジューリングを止める
kubectl delete --ignore-not-found -f infra/gpu-lab/inference.yaml  # 推論Podがあれば削除してGPUを解放する
kubectl delete -f infra/gpu-lab/device-plugin.yaml  # 実習専用のGPUプラグインを削除する
kubectl -n kube-system wait --for=delete pod -l name=amdgpu-dp-ds --timeout=120s  # プラグインのPodが消えるまで最長2分待つ
kubectl drain worker-2 --ignore-daemonsets --timeout=180s  # DaemonSetのPodを除き、残る通常PodをWorker-2から退避する
```

DaemonSetの削除直後は所属Podが終了処理中のことがある。drainで所有元が見つからないと出たら、上記のPodが消えたことを確認してdrainを再試行する。

drain成功後、Worker-2ゲストで `sudo kubeadm reset` の対象を確認して実行し、`sudo poweroff` で通常停止する。
物理ホストで `virsh -c qemu:///system domstate Worker-2` が停止を示し、VFIOとPCIの確認が通ってから続ける。

```bash
kubectl delete node worker-2  # Worker-2のノード登録をクラスタから削除する
kubectl get nodes  # 既存の2台だけがReadyで残っているか確認する
kubectl get pods,svc,ds -A -o wide  # 既存のPod、Service、DaemonSetの状態と配置を実習前と比べる
export LIBVIRT_DEFAULT_URI=qemu:///system  # 物理ホストのシステム用libvirtに接続する
virsh domblklist Worker-2  # 復元対象のVMが参照しているディスクを確認する
virsh snapshot-list Worker-2  # 復元に影響するスナップショットがないか調べる
virsh vol-list images  # ディスクとISOがストレージプール内に残っているか確認する
ls -l ~/Worker-2-hwe-*.xml  # 参加前に保存したXMLの候補を一覧表示する
```

2台Readyと既存アプリの稼働を照合する。子ディスクを破棄すると参加後の変更とモデルキャッシュは失われる。
今回作成した使い捨ての子だけが対象。VMが停止し、スナップショット、ほかのVMの参照、さらに子となるディスクがないことを確認する。
既存の実習環境では物理ホストの検証ディレクトリの `stage4/hwe.xml` が参加前の保存定義。再構築した場合は実習前に保存したXMLを選ぶ。

```bash
read -rp '参加前のXMLの絶対パス: ' saved_xml  # 復元に使うXMLのパスを対話入力し、変数に保存する
virsh define --validate "$saved_xml"  # 保存したVM定義を検証して登録する
virsh domblklist Worker-2  # 起動ディスクが参加前の親に戻ったか確認する
```

vdaが `Worker-2-hwe.qcow2` になったら、親ディスクを停止したまま保持する。
実習用ディスクの削除は別作業とする。今回の実習は `Worker-2-hands-on.qcow2`、以前の検証は `Worker-2-k8s.qcow2` を使った。
削除を検討する際は、復元前の `virsh domblklist Worker-2` の記録を照合し、ほかのVMと差分チェーンから参照されていないことを確認する。

```bash
virsh vol-list images  # 保持する親ディスクとISOが残っているか確認する
virsh list --all  # 停止中も含めてVMの名前と状態を確認する
```

`Worker-2.qcow2`、`Worker-2-hwe.qcow2` とISOは次回も使う。CP-1とWorker-1は実習の開始時点で起動していたので、両方のReadyと既存アプリの稼働を最後に確認する。
