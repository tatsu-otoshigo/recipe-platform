# Worker-2でRX 7800 XTを使う実習

既存のCP-1とWorker-1にGPU専用ノードを1台追加し、Pod内のvLLMで対話する。
2026-12-27に試した構成。通常のアプリはWorker-1で稼働した。

検証時のホストはUbuntu、カーネル7.0.0-44-generic、メモリ約30 GiB。ゲストはUbuntu 24.04、GPUは16 GiB。ホストのカーネル、ゲストのカーネル、Pod内のROCmの版をそれぞれ記録する。
コマンドは各節の実行場所でBashから順に実行し、確認結果が異なればそこで止める。

| いまの状態 | 始める場所 |
|---|---|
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

物理ホストでリポジトリ直下から実行する。kubectlは既存CP-1の管理用コンテキストを使い、envsubst（gettext-base）を用意する。既存クラスタの初期化とFlannelの再適用は不要。
Worker-2のIPはDHCPで変わり得る。SSH鍵のパスは手元に合わせる。

```bash
kubectl config current-context
kubectl cluster-info
kubectl get nodes -o wide
kubectl get pods,svc,ds -A -o wide
kubectl get node worker-2 --ignore-not-found
read -rp 'Worker-2 IPv4: ' addr
worker=ubuntu@"$addr"
ssh -i ~/.ssh/id_ed25519 "$worker" 'hostname; uname -r; df -h /; swapon --show'
```

APIが192.168.122.10:6443、cp-1とworker-1がReady、worker-2が未登録、ゲストのホスト名がworker-2であることを確認。
Worker-2だけで [ノード前提準備の3.1〜3.3](kubeadm-k8s-deploy.md#3-ノード前提準備) を実施する。
検証時はswap無効、overlayとbr_netfilter、IPv4転送とブリッジのiptables処理を有効化し、containerd 2.2.1でSystemdCgroupをtrueにした。
kubelet・kubeadm・kubectlは既存CPと同じ1.37.3-1.1を使った。実習時は次で確認する。

```bash
ssh -i ~/.ssh/id_ed25519 "$worker" 'kubeadm version -o short; systemctl is-active containerd; sudo crictl --runtime-endpoint unix:///run/containerd/containerd.sock info | grep SystemdCgroup'
```

参加時から `gpu-lab=true:NoSchedule` を付け、対応するtolerationを持たない通常Podの新規配置を防ぐ。
[参加テンプレート](../../infra/gpu-lab/join.yaml.template) はホストで展開する。Bashのデバッグ出力を無効にして、CP-1にパスワードなしのsudoで接続できる端末で実行する。
トークンを含む出力は画面・ファイル・Gitに残さない。次は参加を1回だけ試すコマンド。途中で失敗したらノード登録とkubeletログを確認する。

```bash
(
  set +x
  set -euo pipefail
  read -rp "CP-1 SSH user: " CP_USER
  cp_host="${CP_USER}@192.168.122.10"
  test "$(ssh -i ~/.ssh/id_ed25519 "$worker" hostname)" = worker-2
  existing=$(kubectl get node worker-2 --ignore-not-found -o name)
  test -z "$existing"
  join=$(ssh "$cp_host" sudo -n kubeadm token create --ttl 10m --print-join-command)
  read -r tool action endpoint opt JOIN_TOKEN flag CA_HASH <<< "$join"
  trap 'ssh "$cp_host" sudo -n kubeadm token delete "${JOIN_TOKEN%%.*}"' EXIT
  [[ $endpoint == 192.168.122.10:6443 && $CA_HASH == sha256:* && $JOIN_TOKEN == *.* ]]
  export JOIN_TOKEN CA_HASH
  envsubst '${JOIN_TOKEN} ${CA_HASH}' < infra/gpu-lab/join.yaml.template |
    ssh -i ~/.ssh/id_ed25519 "$worker" sudo -n kubeadm join --config /dev/stdin
)
```

```bash
kubectl wait --for=condition=Ready node/worker-2 --timeout=180s
kubectl label node worker-2 node-role.kubernetes.io/worker=
kubectl get nodes -o wide
kubectl describe node worker-2 | grep Taints
kubectl get pods -A -o wide --field-selector spec.nodeName=worker-2
```

3台Ready、worker-2に専用taint、Flannelとkube-proxyがRunningになれば次へ進む。
役割ラベルは一覧表示に使う。配置先は次のnodeSelectorで制限する。

## GPUをPodへ割り当てる

稼働中に定義を検証するときは、作成操作の代わりに一時的な名前でAPIサーバーに検証を依頼できる。

```bash
sed 's/name: rx7800$/name: rx7800-validation/' infra/gpu-lab/inference.yaml | kubectl create --dry-run=server -f -
```

この環境ではAPIサーバーがNotReady・Unreachable用のtolerationを2件自動追加した。既存Podへのserver-side applyでtolerationsが競合した場合は、まず `kubectl get pod -n default rx7800 -o yaml` と照合する。

物理ホストのリポジトリ直下で実行。既存の同名リソースや別のGPUプラグインがあれば重複導入を避ける。
[Device Plugin](../../infra/gpu-lab/device-plugin.yaml) は特権でゲストのsysfsとkubeletのソケットにアクセスする。配置先をworker-2だけに限定した。

```bash
kubectl get ds -A
kubectl create -f infra/gpu-lab/device-plugin.yaml
kubectl -n kube-system rollout status ds/amdgpu-device-plugin-daemonset --timeout=180s
kubectl describe node worker-2 | grep -E 'Taints|amd.com/gpu'
```

CapacityとAllocatableにそれぞれ1が出るまで待つ。割当後もAllocatableは1のままなので、使用中の数はAllocated resourcesで見る。
[推論Pod](../../infra/gpu-lab/inference.yaml) はGPUを1台要求し、共有メモリ用にメモリ上のemptyDirをマウントする。
イメージは検証したdigestに固定。Pod内の常駐コマンドは `sleep infinity` で、推論サーバーは手動起動する。

```bash
kubectl create -f infra/gpu-lab/inference.yaml
kubectl -n default get pod rx7800 -o wide
kubectl -n default describe pod rx7800
kubectl -n default wait --for=condition=Ready pod/rx7800 --timeout=20m
kubectl -n default exec rx7800 -- rocminfo | grep -E 'gfx1101|7800'
```

初回にFlannelのsubnet.env生成待ちやGPU登録待ちが発生した。直後のScheduledとRunningまでイベントを追う。
Pullingが長いときはWorker-2で `df -h /` と `sudo ctr -n k8s.io content active` で空きと進捗を確認する。

## 対話と計測

物理ホストの各端末で `kubectl -n default get pod rx7800 -o wide` を実行し、worker-2でRunningか確認する。
kubectlがCP-1だけにある場合は各端末で先に `ssh -l ユーザー名 192.168.122.10` する。

### 端末1でモデルを読み込む

```bash
kubectl -n default exec -it rx7800 -- bash
```

Pod内で次を実行する。初回はモデルの取得に外部通信が必要。取得済みなら先に `export HF_HUB_OFFLINE=1` を実行できる。

```bash
vllm serve Qwen/Qwen2.5-0.5B-Instruct \
  --revision 7ae557604adf67be50417f59c2c2f167def9a775 \
  --host 127.0.0.1 --port 8000 --dtype float16 \
  --max-model-len 512 --max-num-seqs 1 \
  --gpu-memory-utilization 0.55 --enforce-eager
```

`Application startup complete.` が出るまで待つ。Pod内のループバックで待ち受ける。
PodのRunningだけではAPIの準備完了を判定できない。二重起動は避ける。

### 端末2で会話する

```bash
kubectl -n default exec -it rx7800 -- vllm chat --url http://127.0.0.1:8000/v1
```

`>` に短い質問を入力する。履歴と出力を合わせて512トークンなので、長くなったらCtrl+Dで会話を終了して新しいセッションを開く。
サーバーを止めるときは端末1でCtrl+C。Podを再作成するとコンテナ内のモデルキャッシュは消える。

### 端末3で監視する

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

### 症状から確認する場所を選ぶ

| 症状 | 確認コマンドと判断 |
|---|---|
| Worker-2がNotReady | Worker-2で `sudo journalctl -u kubelet -b -n 60`、ホストで `kubectl get pods -A -o wide`。Flannelとkube-proxyの配置を確認する |
| GPUが0、または表示されない | `kubectl -n kube-system logs ds/amdgpu-device-plugin-daemonset --tail=50`。Worker-2の /dev/kfd とrenderデバイス、ノード名とtaintを照合する |
| PodがPending | `kubectl -n default describe pod rx7800` のEventsを読む。Insufficientなら他Podの割当、taintの警告ならtolerationsを確認する |
| Pod内でGPUを使えない | `kubectl -n default exec rx7800 -- ls -l /dev/kfd /dev/dri`。ゲストのrocminfo結果と比べてVM側とPod側を切り分ける |
| チャットが接続失敗 | 端末1の起動ログを確認し、`kubectl -n default exec rx7800 -- curl -fsS http://127.0.0.1:8000/v1/models` でモデル名を確認する |

## 参加前に戻す

利用者の実習が終わり、復元の指示を受けた時だけ実施する。対象はこの実習で作成したリソースに限る。
事前のPod、Service、DaemonSet一覧と照合する。ほかの利用者のPodや永続データがあれば作業を中止する。

物理ホストで実行する。端末1のサーバーを停止し、対象と配置を確認してから削除する。

```bash
kubectl get pods -A -o wide --field-selector spec.nodeName=worker-2
kubectl get pod -n default rx7800 -o wide
kubectl get ds -n kube-system amdgpu-device-plugin-daemonset -o wide
kubectl cordon worker-2
kubectl delete -f infra/gpu-lab/inference.yaml
kubectl delete -f infra/gpu-lab/device-plugin.yaml
kubectl drain worker-2 --ignore-daemonsets --timeout=180s
```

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

vdaが `Worker-2-hwe.qcow2` に戻り、破棄対象が未参照と確認できたら次を実行する。

```bash
virsh vol-delete --pool images Worker-2-k8s.qcow2
virsh vol-list images
virsh list --all
```

`Worker-2.qcow2` と `Worker-2-hwe.qcow2`、ISOは保持する。今回の実習前はWorker-1とCP-1も停止していた。
元の停止状態に戻す際はWorker-1、CP-1の順に各ゲストで通常停止し、ホストで状態を確認する。
