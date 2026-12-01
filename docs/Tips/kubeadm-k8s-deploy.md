# ローカルKubernetes環境・kubeadm構築手順

更新日：2026-12-01

## 目次

- [目的と現在の状態](#目的と現在の状態)
- [ホストの情報](#ホストの情報)
- [VM構成](#vm構成)
- [ネットワーク方針](#ネットワーク方針)
  - [確認済みのサブネット一覧](#確認済みのサブネット一覧)
  - [自宅ネットワークとVMの構成図](#自宅ネットワークとvmの構成図)
    - [物理ネットワーク](#物理ネットワーク)
    - [開発PC内部の仮想ネットワーク](#開発pc内部の仮想ネットワーク)
  - [Kubernetes用のネットワーク](#kubernetes用のネットワーク)
- [全体の流れ](#全体の流れ)
- [段階一覧](#段階一覧)
- [各段階の要点](#各段階の要点)
  - [2 VM作成](#2-vm作成)
    - [2.1 ホストでSSH鍵を準備する](#21-ホストでssh鍵を準備する)
    - [2.2 共通のuser-dataを設定する](#22-共通のuser-dataを設定する)
    - [2.3 ストレージプールを準備する](#23-ストレージプールを準備する)
    - [2.4 VMディスクとcloud-init設定ディスクを準備する](#24-vmディスクとcloud-init設定ディスクを準備する)
    - [2.5 適用と接続確認](#25-適用と接続確認)
  - [3 ノード前提準備](#3-ノード前提準備)
    - [3.1 OS設定（両VMで実行）](#31-os設定両vmで実行)
  - [4 Control Plane初期化](#4-control-plane初期化)
  - [5 Worker参加](#5-worker参加)
  - [6〜7 イメージの準備とデプロイ](#67-イメージの準備とデプロイ)
  - [8 外部からの確認](#8-外部からの確認)
- [対象外 (後続タスク)](#対象外-後続タスク)
- [環境を変更する操作の扱い](#環境を変更する操作の扱い)
- [更新の目安](#更新の目安)
- [参考資料](#参考資料)

## 目的と現在の状態

開発PC上のVMにkubeadmでControl Plane 1台・Worker 1台のKubernetesクラスタを構築し、`apps/web`（Next.js）のコンテナをデプロイする。ホストのブラウザからトップページを表示することをゴールとする。後からWorkerを追加し、ノード参加やPodの分散配置も検証する。

本書にホスト・VM・ネットワークの環境情報と再構築手順をまとめる。基本方針は [概要設計](../overview.md) に従い、VM・ネットワーク定義は [infra/libvirt](../../infra/libvirt/README.md) で管理する。2026-11-29のユーザー操作ログで、Ubuntu cloud imageのチェックサム一致と、2台分の仮想ディスクの30GiBへの拡張・所有者・権限設定を確認した。VM起動・クラスタ構築は未確認。前提準備とクラスタ構築はWBSのT-066〜T-068に対応する。

## ホストの情報

2026-11-29にCodexが読み取りコマンドで確認した値。

| 項目 | 確認結果 |
|---|---|
| OS | Ubuntu 24.04.1 LTS（x86_64） |
| CPU | AMD Ryzen 7 9700X、8コア・16スレッド |
| メモリ | OS認識約30GiB |
| Ubuntu用ストレージ | NVMe SSD 約238GiB、ルートファイルシステム ext4 |
| ディスク空き容量 | 約167GiB（確認時点） |
| 仮想化対応 | AMD-V対応、`kvm`・`kvm_amd`モジュール読み込み済み |
| 仮想化関連ツール | QEMU・virsh導入済み、virsh 10.0.0 |
| ホストのswap | 8GiB、確認時点の使用量0B |

確認には `lscpu`、`free -h`、`lsblk`、`df -h`、`lsmod`、`virsh --version`、`/etc/os-release` を使用した。空き容量やメモリ使用量は変動する。

Codexの実行環境からは `/dev/kvm` が見えなかった。実行環境の制限の可能性もあるため、ホスト側でKVMを利用したVM起動ができることを別途確認する。

## VM構成

仮想化基盤はKVM/QEMU、VM・仮想ネットワークの管理はlibvirtを使う。ゲストOSはUbuntu 24.04 LTSのクラウドイメージとし、cloud-initで初回設定する。

| libvirt VM名 | 役割 | OSホスト名 | vCPU | メモリ | ディスク | IP |
|---|---|---|---:|---:|---:|---|
| CP-1 | Control Plane | cp-1 | 2 | 4GiB | 30GiB | 192.168.122.10 |
| Worker-1 | Worker | worker-1 | 2 | 4GiB | 30GiB | 192.168.122.11 |

接続先は既存のlibvirt `default`。各VMのMACアドレスに対するDHCP予約でIPを維持する定義を作成済みで、適用は未実施。2026-11-29に `qemu:///system` の既存VM・DHCP予約・リースが空であることを確認した。

合計は4 vCPU・8GiB・60GiB。ホストにメモリ約22GiBを残す割り当てだが、ホストOSや開発ツールもその領域を使う。各ソフトウェアの詳細バージョンは未確定。

ログインは一般ユーザーのSSH鍵認証とし、パスワードなしsudoを許可する。OSホスト名はKubernetes用に小文字とする。

アプリはポート3000を使用し、Kubernetesマニフェストは `platform/kubernetes/base/` と `overlays/local/` に配置する方針。

## ネットワーク方針

**2台のVMを、ホスト内の同一NATネットワークへ接続する。**

### 確認済みのサブネット一覧

2026-11-29にホスト側で `ip`、`nmcli`、`virsh net-list --all`、`virsh net-dumpxml default` を読み取り確認した。

| ネットワーク名 | CIDR |
|---|---|
| 自宅LAN | `192.168.0.0/24` |
| libvirt `default` | `192.168.122.0/24` |
| Docker `docker0` | `172.17.0.0/16` |

接続・設定の補足（確認時点）：

- 自宅LANのゲートウェイは `192.168.0.1`。開発PCは有線LANの `eno1` に `192.168.0.3/24` を持ち、DHCP由来の経路を使用している。Wi-Fiの `wlp10s0` は未接続。
- libvirt `default` はNAT方式で、active・永続化・自動起動有効。仮想ブリッジは `virbr0`、ゲートウェイは `192.168.122.1`、DHCP払い出し範囲は `192.168.122.2`〜`192.168.122.254`。
- `docker0` はDOWN。別途存在する `br1` は `192.168.0.4/24` を持ち、自宅LANと同じサブネットに属するため一覧には重複掲載していない。`br1` はlinkdownで用途未確認。

上記IPv4範囲は互いに重複していない。確認時点の `virbr0` はリンク状態がDOWNだったが、libvirt上のネットワークはactiveだった。

ホストではIPv6のアドレス・デフォルト経路も確認した。個別のグローバルIPv6アドレスは本書には記載せず、VMのIPv6利用方針は未決定とする。

### 自宅ネットワークとVMの構成図

物理接続とホスト内部を別の図に分ける。NICは丸みのある接続口、機器は四角、サブネットは破線の囲みで表す。VMは予定構成であり未構築。ルーターまでの中間機器は簡略化している。

#### 物理ネットワーク

```mermaid
flowchart LR
    internet(("インターネット"))
    subgraph lan["物理LANのサブネット：192.168.0.0/24"]
        router["自宅ルーター<br/>192.168.0.1"]
        subgraph pc["開発PC（物理マシン）"]
            nic(["物理NIC：eno1<br/>192.168.0.3/24"])
        end
        router ---|"有線LAN"| nic
    end
    internet --- router

    classDef device fill:#e8eef7,stroke:#334155
    classDef port fill:#fff4d6,stroke:#92400e
    class router device
    class nic port
    style lan fill:none,stroke:#64748b,stroke-dasharray:6 4
    style pc fill:#f8fafc,stroke:#334155
```

#### 開発PC内部の仮想ネットワーク

```mermaid
flowchart TB
    subgraph host["開発PC：Ubuntu 24.04.1 LTS（上図と同じPC）"]
        nic(["物理NIC：eno1<br/>192.168.0.3/24"])
        nat{{"ホストのルーティング・NAT<br/>libvirt default"}}

        subgraph subnet["仮想サブネット：192.168.122.0/24"]
            bridge[["仮想ブリッジ：virbr0<br/>ホスト側IP：192.168.122.1/24"]]
            subgraph cp["CP-1（予定）：2 vCPU / 4GiB"]
                cpnic(["仮想NIC<br/>192.168.122.10/24"])
            end
            subgraph worker["Worker-1（予定）：2 vCPU / 4GiB"]
                wnic(["仮想NIC<br/>192.168.122.11/24"])
            end
            bridge -.- cpnic
            bridge -.- wnic
        end
        nic -.- nat
        nat -.- bridge
    end

    classDef port fill:#fff4d6,stroke:#92400e
    classDef virtual fill:#e0f2fe,stroke:#0369a1
    class nic,cpnic,wnic port
    class nat,bridge virtual
    style host fill:#f8fafc,stroke:#334155
    style subnet fill:none,stroke:#0369a1,stroke-dasharray:6 4
    style cp fill:#e8eef7,stroke:#334155
    style worker fill:#e8eef7,stroke:#334155
```

| 表現 | 意味 |
|---|---|
| 実線の接続 | 物理ネットワーク接続（自宅LAN・上流回線） |
| 破線の接続 | ホスト内部の仮想接続・論理的な通信経路 |
| 実線の囲み | 物理マシンまたはVMの境界 |
| 破線の囲み | IPサブネットの範囲（機器ではない） |
| 黄色の丸みのある形 | 物理NIC・仮想NICなどの接続口 |
| 青色の形 | 仮想ブリッジ・NATなどホスト内のネットワーク機能 |

VM同士は仮想ブリッジ経由で通信する。外部への通信はホストのルーティング・NAT、物理NIC、自宅ルーターを経由する。NATの図形はホストの処理を表し、独立した機器ではない。ホストからVMへのSSH・kubectlも仮想ネットワークを通るため、操作専用の線は省略した。

自宅LANの他端末からVMへの直接接続は初期構成の対象外とする。

### Kubernetes用のネットワーク

| 用途 | CIDR候補 | 状態 |
|---|---|---|
| Pod | `10.244.0.0/16` | flannelを使う場合の候補。CNIは未確定 |
| Service | `10.96.0.0/12` | kubeadm既定値を使う候補 |

Pod用・Service用CIDRはlibvirtのXMLには設定せず、Kubernetes初期化・CNI設定時に確定する。VMネットワーク・自宅LAN・Docker・VPN等の既存経路と重複させない。クラスタ構築後は変更しにくいため、初期化前に確認する。

## 全体の流れ

```mermaid
flowchart LR
    s1["1 構成の確定"] --> s2["2 VM作成"]
    s2 --> s3["3 ノード前提準備"]
    s3 --> s4["4 Control Plane初期化"]
    s4 --> s5["5 Worker参加"]
    s5 --> s6["6 イメージの準備"]
    s6 --> s7["7 アプリのデプロイ"]
    s7 --> s8["8 外部からの確認"]
    s8 --> s9["9 停止・再起動と記録"]
```

## 段階一覧

| 段階 | 作業の目的 | 何をするか | 完了条件 |
|---|---|---|---|
| 1 構成の確定 | 作成前に迷う点を決め、再現できるようにする | OS、VM名、固定IP、Pod/Service CIDR、CNIを決めて記録する | 上記がドキュメントに記載され、CIDRが既存経路 (`ip route`) と重複していない |
| 2 VM作成 | 2台のノードを用意する | cloud imageの取得・検証、VMごとのqcow2コピー・拡張、cloud-init (user-data / meta-data) 作成、管理するXMLから2台を定義・起動 | `virsh list` で2台が `running`。ホストからパスワードなしでSSH接続できる。VM同士のpingとVMから外部への通信ができる。再起動後も同じIP |
| 3 ノード前提準備 (T-066) | kubeadmが動く条件を両ノードに揃える | swap無効化、カーネルモジュール (`overlay`, `br_netfilter`)、sysctl、コンテナランタイム (containerd)、kubeadm / kubelet / kubectl導入 | 両ノードでswapが0、containerdが `active`、`kubeadm version` と `kubelet --version` が表示される。設定内容が記録されている |
| 4 Control Plane初期化 | クラスタの中枢を立ち上げる | `kubeadm init` (Pod CIDR指定)、`kubeconfig` 設定、CNI導入 | `kubectl get nodes` でcp-1が `Ready`。`kube-system` のPodが全て `Running` |
| 5 Worker参加 | ノード追加とPod分散を確認する | `kubeadm join` でworker-1を参加させる | `kubectl get nodes` に2台が `Ready`。テスト用Deploymentのレプリカが両ノードに配置される |
| 6 イメージの準備 | クラスタがアプリのイメージを取得できるようにする | `apps/web` のイメージをビルドし、各ノードのcontainerdへ取り込む。または、ローカルレジストリを使う | 各ノードで対象イメージが参照でき、Podが `ImagePullBackOff` にならない |
| 7 アプリのデプロイ | アプリをクラスタ上で動かす | Deployment・Service等のマニフェストを `platform/kubernetes/base/` に作成し、`overlays/local/` で環境差分を管理して適用する | `kubectl get pods` でPodが `Running` / `Ready`。`kubectl logs` で起動ログを確認できる |
| 8 外部からの確認 | ホストのブラウザからアプリを使えることを確かめる | NodePortまたはIngressで公開し、ホストからアクセスする | ブラウザで `http://<ノードIP>:<ポート>` を開き、トップページのタイトルが表示される |
| 9 停止・再起動と記録 | 再現性と運用手順を残す | VM・クラスタの停止と再起動を試し、手順書とWBS・`STATUS.md` を更新する | 停止・再起動後も、手作業を最小限にしてトップページが表示される。手順が `docs/` に記録されている |

## 各段階の要点

### 2 VM作成

定義ファイルは [infra/libvirt](../../infra/libvirt/README.md) に置く。以下は再構築用の手順であり、記載しただけでは実環境へ適用されない。VM起動の詳細コマンドは、その段階を進める際に追記する。

#### 2.1 ホストでSSH鍵を準備する

以下はVM内ではなく、接続元のUbuntuホストで実行する。鍵はリポジトリの外の `~/.ssh/` に保存する。既存の鍵を再利用する場合は、その秘密鍵と公開鍵のペアを使用し、再生成しない。

```bash
mkdir -p ~/.ssh
chmod 700 ~/.ssh

# 同名の鍵がある場合は上書きしない。
if [ -e ~/.ssh/id_ed25519 ] || [ -e ~/.ssh/id_ed25519.pub ]; then
  echo '鍵が存在します。再利用するか、別のファイル名を選んでください。'
else
  ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -C recipe-k8s
fi
```

対話でパスフレーズを設定する。これは接続元の秘密鍵を保護するもので、VMのログインパスワードやsudoとは別。

| ファイル | 用途 |
|---|---|
| `~/.ssh/id_ed25519` | 秘密鍵。接続元で保管し、Git・VM・user-dataへコピーしない |
| `~/.ssh/id_ed25519.pub` | 公開鍵。user-dataを通して両VMに登録する |

公開鍵の形式を確認してから、その内容を表示する。

```bash
ssh-keygen -l -f ~/.ssh/id_ed25519.pub
cat ~/.ssh/id_ed25519.pub
```

最初のコマンドで鍵の指紋が表示されることを確認する。2つ目のコマンドで表示された `ssh-ed25519` から始まる1行全体を使用する。ファイル名や鍵の指紋を公開鍵欄に記載しない。今回のホストでは既存の `id_ed25519` の鍵ペアを利用する。別名の鍵を使う場合は、公開鍵の参照先と後述のSSH接続時の `-i` の指定を揃える。

#### 2.2 共通のuser-dataを設定する

以降のリポジトリ内コマンドはリポジトリルートで実行する。

```bash
# 編集済みの設定がある場合は上書きしない。
if [ ! -e infra/libvirt/cloud-init/user-data.yaml ]; then
  cp infra/libvirt/cloud-init/user-data.yaml.example infra/libvirt/cloud-init/user-data.yaml
fi
```

`user-data.yaml` の `REPLACE_LOGIN_USER` をVM内のログインユーザー名にし、`REPLACE_SSH_PUBLIC_KEY` を先ほど表示した公開鍵の1行全体に置き換える。`ssh_authorized_keys` のリスト項目としてインデントを維持する。2台で同じuser-dataを使用する。

`sudo: "ALL=(ALL) NOPASSWD:ALL"` は、そのユーザーにパスワードなしのsudoを許可する設定なので維持する。`lock_passwd: true`、`ssh_pwauth: false`、`disable_root: true` も維持し、一般ユーザーのSSH鍵認証でログインする。

```bash
cloud-init schema -c infra/libvirt/cloud-init/user-data.yaml
git check-ignore -v infra/libvirt/cloud-init/user-data.yaml
```

スキーマ検証が成功し、2つ目のコマンドで除外ルールが表示されることを確認する。スキーマ検証だけでは公開鍵の有効性までは確認できないため、貼り付け元の鍵の形式確認と、後述の実際のSSH接続も行う。ISO作成前に、`ssh_authorized_keys` の値が公開鍵の1行全体と一致することも確認する。公開鍵を表示するだけではuser-dataへ反映されない。

#### 2.3 ストレージプールを準備する

VMディスク・設定ISOの保存先を、ディレクトリ型プール `images`（`/var/lib/libvirt/images`）として管理する。定義は [images.xml](../../infra/libvirt/pools/images.xml) に置く。

XMLには名前・パス・権限を記載する。権限は確認済みの既存設定に合わせて `0711`、所有者・グループはroot（UID/GIDともに0）とする。実行時に計算される容量・使用量・空き容量は記載しない。UUIDも省略し、新規登録時に自動生成する。自動起動はXMLとは別に設定する。

以下はホスト上で、リポジトリルートから実行する。まず定義を検証し、接続先と既存プールを確認する。

```bash
virt-xml-validate infra/libvirt/pools/images.xml storagepool
virsh -c qemu:///system uri
virsh -c qemu:///system pool-list --all
```

現在のホストでは、初回準備時のユーザー操作で `images` がactive・自動起動有効であることと、パス・権限が上記と一致することを確認済み。既存プールの再登録・再起動は不要。プール定義と実際のディレクトリの所有者・権限を確認する場合は次を実行する。

```bash
virsh -c qemu:///system pool-dumpxml images
virsh -c qemu:///system pool-info images
sudo stat -c '%a %U:%G %n' /var/lib/libvirt/images
```

ディレクトリ自体は `711 root:root` を維持する。ファイルの `chown` では対象のファイル名まで指定し、保存先ディレクトリの所有者をQEMU実行ユーザーへ変更しない。

ディレクトリ自体の所有者を誤って変更した場合のみ、次で元に戻して確認する。`-R` は付けず、中にあるVMディスク・ISOの所有者は変更しない。

```bash
sudo chown root:root /var/lib/libvirt/images
sudo stat -c '%a %U:%G %n' /var/lib/libvirt/images
```

`711 root:root /var/lib/libvirt/images` と表示されることを確認する。

**以下は再構築先に `images` プールが存在しない場合のみ実行する。** 同じ保存先が別名のプールとして登録されている場合も、その定義を確認してから進める。環境への適用操作に当たる。

```bash
# 永続的なプール定義を登録する。
virsh -c qemu:///system pool-define infra/libvirt/pools/images.xml
```

保存先ディレクトリが存在しない新規環境では、起動前に次でディレクトリを作成する。既存ディレクトリを再利用する場合は実行せず、パス・権限を確認する。

```bash
virsh -c qemu:///system pool-build images
```

未起動のプールを起動し、自動起動を設定する。

```bash
virsh -c qemu:///system pool-start images
virsh -c qemu:///system pool-autostart images
virsh -c qemu:///system pool-list --all
virsh -c qemu:///system pool-dumpxml images
```

`images` がactive・自動起動有効で、保存先・権限が管理するXMLと一致していることを確認する。プールはディレクトリを管理対象にするもので、容量予約やVMディスクの作成は行わない。ファイルを `qemu-img` 等で作成した後、libvirtの一覧に反映する場合は `virsh -c qemu:///system pool-refresh images` を使う。仮想ディスク・設定ISO自体はGit管理しない。

#### 2.4 VMディスクとcloud-init設定ディスクを準備する

以下はUbuntuホストで行う。Ubuntu 24.04 LTS（Noble）のcloud imageをVMごとにコピーし、それぞれ30GiBへ拡張する。各コピーはベースイメージへのbacking file参照を持たない独立したqcow2とする。XMLはディスクを参照するだけで、ファイルの作成・拡張は行わない。

**ベースイメージの取得と検証**

初回取得時に次を実行する。既に取得済みの場合は既存イメージと対応する `SHA256SUMS` を使い、上書きダウンロードしない。`current` の内容は更新されるため、同じOS内容で再構築する場合は、検証したイメージとチェックサム一覧をセットで保管する。いずれもリポジトリ外の保存先に置く。

```bash
sudo mkdir -p /var/lib/libvirt/images/base
cd /var/lib/libvirt/images/base
sudo curl -fLO https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
sudo curl -fLO https://cloud-images.ubuntu.com/noble/current/SHA256SUMS
sha256sum -c SHA256SUMS --ignore-missing
qemu-img info noble-server-cloudimg-amd64.img
```

`noble-server-cloudimg-amd64.img: OK` と `file format: qcow2` を確認してから進める。今回取得したイメージは、拡張前の `virtual size` が3.5GiB、`disk size` が約593MiBだった。配布イメージの更新により、これらの値は変わる。

**VMごとのコピーと拡張**

以下は新規ディスクを作成するときの手順。まず作成先に同名ファイルがないことを確認する。コメントとコマンドを別の行にし、確認コマンド自体を実行する。

```bash
cd /var/lib/libvirt/images
# 同名ファイルがないことを確認する。
sudo ls -l CP-1.qcow2 Worker-1.qcow2
```

両方とも `No such file or directory`（ファイルが存在しない）が表示された場合のみ、次を実行する。既に存在する場合は、そのディスクの用途と状態を確認し、作成済みのディスクを上書きしない。コピーには上書きを防ぐ `-n` を付ける。VM稼働中のディスクに `qemu-img resize` を実行しない。

```bash
sudo cp -n base/noble-server-cloudimg-amd64.img CP-1.qcow2
sudo cp -n base/noble-server-cloudimg-amd64.img Worker-1.qcow2
sudo qemu-img resize CP-1.qcow2 30G
sudo qemu-img resize Worker-1.qcow2 30G
sudo qemu-img info CP-1.qcow2
sudo qemu-img info Worker-1.qcow2
```

両方の `file format` が `qcow2`、`virtual size` が `30 GiB (32212254720 bytes)` であることを確認する。`virtual size` はVMに見せる容量で、`disk size` はホスト上の実使用量。qcow2は書き込みに応じて実使用量が増えるため、拡張直後の実使用量が約593MiBでも問題ない。VM内のパーティション・ファイルシステムの拡張は別の処理なので、初回起動後にVM内の `lsblk`・`df -h /` で確認する。

**所有者と権限の設定**

ホスト上のQEMU実行ユーザー・グループを確認する。今回のUbuntuホストでは `libvirt-qemu` ユーザーの主グループが `kvm`（GID 993）だった。

```bash
getent passwd libvirt-qemu
getent group kvm
sudo chown libvirt-qemu:kvm CP-1.qcow2 Worker-1.qcow2
sudo chmod 640 CP-1.qcow2 Worker-1.qcow2
sudo ls -lh CP-1.qcow2 Worker-1.qcow2
```

両方が `-rw-r-----`、所有者 `libvirt-qemu`、グループ `kvm` であることを確認する。QEMU実行ユーザーに読み書きを許可し、その他ユーザーへのアクセスを制限する。別ホストではQEMU実行ユーザー・グループを確認してから設定する。

保存先ディレクトリは `0711` のため、一般ユーザーの `ls` が `Permission denied` となるのは既存設定どおり。確認時は `sudo ls` を使用し、一覧表示のためにディレクトリの権限を広げない。作成先はXMLの参照先 `/var/lib/libvirt/images/CP-1.qcow2`・`/var/lib/libvirt/images/Worker-1.qcow2` と一致する。

**cloud-init設定ディスク**

共通のuser-dataとVMごとのmeta-dataからNoCloud形式のISOを生成する。以下はホスト上で行う。初回のみ `cloud-localds` を含むパッケージを導入する。

```bash
sudo apt install -y cloud-image-utils
```

2.2の公開鍵・スキーマ検証を完了してから、次をリポジトリルートで実行する。設定ファイルを作業用ディレクトリへコピーせず、Gitで管理する配置から直接読み込む。編集したuser-dataを取り違えないようにし、ISOだけをリポジトリ外に生成する。`cloud-localds` がISO内のファイル名を `user-data`・`meta-data` にするため、入力元の `.yaml` を改名する必要はない。

```bash
cd ~/projects/recipe-platform
mkdir -p ~/vm-seed
cloud-localds --filesystem iso9660 ~/vm-seed/CP-1-seed.iso \
  infra/libvirt/cloud-init/user-data.yaml \
  infra/libvirt/cloud-init/CP-1/meta-data.yaml
cloud-localds --filesystem iso9660 ~/vm-seed/Worker-1-seed.iso \
  infra/libvirt/cloud-init/user-data.yaml \
  infra/libvirt/cloud-init/Worker-1/meta-data.yaml
blkid ~/vm-seed/CP-1-seed.iso ~/vm-seed/Worker-1-seed.iso
isoinfo -R -i ~/vm-seed/CP-1-seed.iso -f
isoinfo -R -i ~/vm-seed/Worker-1-seed.iso -f
```

両ISOの `LABEL="cidata"`・`TYPE="iso9660"` と、収録ファイル `/user-data`・`/meta-data` を確認する。ISOをXMLの参照先へ配置し、所有者・権限を設定する。**以下は新規VMの初回起動前に行う。** 既存ISOを置き換える場合は、使用しているVMを停止し、対象を確認してから実行する。

```bash
sudo cp ~/vm-seed/CP-1-seed.iso ~/vm-seed/Worker-1-seed.iso /var/lib/libvirt/images/
sudo chown libvirt-qemu:kvm \
  /var/lib/libvirt/images/CP-1-seed.iso \
  /var/lib/libvirt/images/Worker-1-seed.iso
sudo chmod 640 \
  /var/lib/libvirt/images/CP-1-seed.iso \
  /var/lib/libvirt/images/Worker-1-seed.iso
sudo ls -lh \
  /var/lib/libvirt/images/CP-1-seed.iso \
  /var/lib/libvirt/images/Worker-1-seed.iso
virsh -c qemu:///system pool-refresh images
```

両ファイルが `-rw-r----- libvirt-qemu kvm` であることを確認する。ISOの名前はXMLに合わせて `CP-1-seed.iso`・`Worker-1-seed.iso` とし、大文字・小文字を一致させる。

保存先は一般ユーザーに一覧権限がないため、`sudo ls /var/lib/libvirt/images/*-seed.iso` のようなワイルドカード指定は使わない。`*` はsudoの実行前に一般ユーザーのシェルが展開するため、この環境では展開できない。上記のように対象の絶対パスを列挙する。

cloud-initは主に初回起動時に処理される。ファイルの編集だけで既存VMへすべての設定が再適用されるわけではない。

VMのみを再構築する場合は、接続元の既存鍵を再利用できる。ホストの再構築等で鍵を新しく生成した場合は、user-dataの公開鍵も更新し、その内容で設定ディスクを再生成してから新しいVMを起動する。

#### 2.5 適用と接続確認

以下は新規構築時の手順。設定ファイルを作成しただけでは環境へ適用されない。既にVM起動・DHCP予約まで完了している場合は、登録・起動を繰り返さずSSH接続確認へ進む。

**接続先と準備済みファイルの確認**

同じシェルで以下を実行する。`LIBVIRT_DEFAULT_URI` により、以降の `virsh` は `qemu:///system` を操作する。

```bash
export LIBVIRT_DEFAULT_URI=qemu:///system
cd ~/projects/recipe-platform/infra/libvirt
sudo ls -l /var/lib/libvirt/images/{CP-1,Worker-1}.qcow2 \
  /var/lib/libvirt/images/{CP-1,Worker-1}-seed.iso
virsh list --all
```

4ファイルが存在し、所有者・グループが `libvirt-qemu:kvm`、権限が `-rw-r-----` であることを確認する。`{CP-1,Worker-1}` はBashが決まった2つの名前へ展開するため、ディレクトリの一覧権限を必要とする `*` と違い、この環境でも使用できる。VM一覧に同名VMがある場合は、既存定義を上書きせず内容を確認する。

**現行ネットワークの保存と差分確認**

```bash
network_backup_dir=$(mktemp -d /tmp/recipe-libvirt-network.XXXXXX)
virsh net-dumpxml default > "$network_backup_dir/default-live.xml"
virsh net-dumpxml default --inactive > "$network_backup_dir/default-persistent.xml"
diff -u "$network_backup_dir/default-live.xml" networks/default.xml
```

変更前の稼働中・永続設定を一時ディレクトリへ保存する。今回の初回適用前は、設定上の差分がDHCP予約の `<host>` 2行だけであることを確認した。XMLコメントと末尾空行の差は設定変更ではない。`diff` は差分があると終了コード1になる。UUID・NAT・ブリッジ・サブネットなどに想定外の変更があれば、適用前に確認する。

**DHCP予約の反映（次のどちらか一方）**

予約値の正本は `networks/default.xml`。予約2件だけを追加する場合は、次の方法で稼働中・永続設定の両方を更新できる。ネットワークの再起動は不要。既に同じ予約が存在する場合は追加を繰り返さない。

```bash
virsh net-update default add-last ip-dhcp-host \
  "<host mac='52:54:00:12:20:10' name='cp-1' ip='192.168.122.10'/>" \
  --live --config
virsh net-update default add-last ip-dhcp-host \
  "<host mac='52:54:00:12:20:11' name='worker-1' ip='192.168.122.11'/>" \
  --live --config
```

今回のユーザー操作では、VM起動前に次の方法でXML全体を登録し、ネットワークを再起動して反映した。`net-define` だけでは稼働中の設定は変わらない。**この方法は `default` を利用するVMがすべて停止している場合に限る。** `net-destroy` はネットワークを停止し、接続中VMの通信に影響する。

```bash
virsh net-define --validate networks/default.xml
virsh net-destroy default && virsh net-start default
```

いずれかの方法で反映した後、次で稼働中・永続設定の両方に予約2件があることと、ネットワークがactive・自動起動有効・永続化済みであることを確認する。

```bash
virsh net-dumpxml default --xpath '/network/ip/dhcp/host'
virsh net-dumpxml default --inactive --xpath '/network/ip/dhcp/host'
virsh net-list --all
```

**VMの登録・起動とIP確認**

```bash
virsh define --validate domains/CP-1.xml
virsh define --validate domains/Worker-1.xml
virsh start CP-1
virsh start Worker-1
virsh list --all
virsh domiflist CP-1
virsh domiflist Worker-1
virsh domifaddr CP-1
virsh domifaddr Worker-1
```

`define --validate` はXMLをスキーマ検証して永続定義を登録し、`start` は登録したVMを起動する。`domiflist`・`domifaddr` の対象VMは1回につき1台指定する。初回起動直後はIP取得まで少し時間がかかる場合がある。

| VM名 | 状態 | 接続先ネットワーク | MACアドレス | 取得IP |
|---|---|---|---|---|
| CP-1 | running | default | `52:54:00:12:20:10` | `192.168.122.10/24` |
| Worker-1 | running | default | `52:54:00:12:20:11` | `192.168.122.11/24` |

`vnet0`・`vnet1` などのホスト側インターフェース名は起動状況で変わるため、名前自体を完了条件にしない。IPが表示されてもSSH接続・cloud-init完了の確認は別途行う。

**SSH接続と初期設定の確認**

完了条件は各VMへ指定ユーザーでSSH鍵認証できること、`cloud-init status --wait` がエラーなく完了すること、再起動後も予約したIPで接続できること。

VM起動・DHCP予約の反映後、ホストで以下を実行する。ユーザー名はuser-dataで設定した値へ置き換える。

```bash
vm_login_user='REPLACE_LOGIN_USER'
ssh -o IdentitiesOnly=yes -i ~/.ssh/id_ed25519 "${vm_login_user}@192.168.122.10"
# CP-1での確認が終わったらexitでホストへ戻り、Worker-1へ接続する。
ssh -o IdentitiesOnly=yes -i ~/.ssh/id_ed25519 "${vm_login_user}@192.168.122.11"
```

各VM内で以下を実行し、初回設定の完了とパスワードなしsudoを確認する。

```bash
cloud-init status --wait
sudo -n whoami
```

cloud-initがエラーなく完了し、`sudo -n whoami` が `root` を返すことを確認する。

**作業再開時のホスト操作（2026-12-01）**

ホストでVMの状態を確認し、停止しているVMを起動する。次の共通コマンドは `vm_name` を `CP-1`・`Worker-1` に置き換えて、それぞれに実行する。既に `running` のVMへ `start` を繰り返す必要はない。

```bash
virsh -c qemu:///system list --all
vm_name='CP-1'
virsh -c qemu:///system start "$vm_name"
virsh -c qemu:///system list --all
```

起動後は前述の予約IPへSSH接続し、各VM内で後述のOS設定を行う。ホスト履歴では両VMの起動・SSH接続に加え、CP-1への次の再起動要求を確認した。

```bash
virsh -c qemu:///system reboot CP-1
```

再起動要求の受付と再起動の成立は別である。今回の履歴にはコマンドの日時・出力・終了コードがないため、この要求で再起動したとは断定しない。再起動の成立はゲストのboot IDと起動履歴で確認する（3.1参照）。Worker-1への同じホスト操作は今回追加された履歴にはなく、両VM内にはゲスト側の再起動操作が残っている。

### 3 ノード前提準備

- 今回はswapを使わない方針とし、現在の状態と起動時の設定を確認する。
- 両ノードのOS設定は [Ansible](../../infra/ansible/README.md) で管理する。以後のOS設定の適用・確認は同READMEを入口とする。
- kubeadm / kubelet / kubectlは公式のaptリポジトリから導入し、意図しない自動更新を防ぐためバージョンを固定 (`apt-mark hold`) する。

#### 3.1 OS設定（両VMで実行）

以下はCP-1・Worker-1の**それぞれにSSH接続し、各VM内で実行する**。共通のコマンドは1回だけ記載する。ホストOSの設定は変更しない。

この節のコマンドは初回に手動設定した内容の記録。以後は [OS設定用Playbook](../../infra/ansible/playbooks/os-setup.yml) と [実行手順](../../infra/ansible/README.md) を使う。Ansibleの対象はswap・カーネルモジュール・sysctlのみで、再起動は別途実施する。

**swapの確認と無効化**

```bash
hostname
swapon --show
free -h
sudo swapoff -a
sudo cp -a /etc/fstab /etc/fstab.bak
grep -n swap /etc/fstab
```

`hostname` で接続先を確認する。`swapon --show` が空で、`free -h` のSwap合計が0Bならswapは使われていない。`swapoff -a` は現在のswapを無効にする操作で、起動時の設定は変更しない。

今回の両VMには `/etc/fstab` にswapの登録がなく、ファイルの編集は行っていない。`grep` に一致がない場合の終了ステータス1は、ここでは該当行がないことを示す。バックアップは初回編集前に作成し、再作業時には既存バックアップを上書きしない。別環境でswapの有効な登録がある場合は、保存したうえで該当行をコメントアウトし、再起動後に確認する。

**カーネルモジュールの確認・読み込み・永続化**

```bash
modinfo -F filename overlay
modinfo -F filename br_netfilter
modinfo -F filename bridge
modinfo -F depends br_netfilter
lsmod | grep -E '^(overlay|br_netfilter|bridge)\s'

sudo modprobe overlay
sudo modprobe br_netfilter

sudo tee /etc/modules-load.d/k8s.conf <<'EOF'
overlay
br_netfilter
EOF

cat /etc/modules-load.d/k8s.conf
lsmod | grep -E '^(overlay|br_netfilter|bridge)\s'
```

`overlay` はコンテナのファイルシステムで利用し、`br_netfilter` はブリッジを通る通信をフィルタリングするために利用する。`bridge` は依存関係で読み込まれるため、永続設定には `overlay` と `br_netfilter` を記載する。`modprobe` は現在のOSへ読み込み、`/etc/modules-load.d/k8s.conf` は次回起動時の読み込みを指定する。

**通信設定の保存と適用**

```bash
sysctl net.bridge.bridge-nf-call-iptables
sysctl net.bridge.bridge-nf-call-ip6tables
sysctl net.ipv4.ip_forward

sudo tee /etc/sysctl.d/99-kubernetes.conf <<'EOF'
net.bridge.bridge-nf-call-iptables = 1
net.bridge.bridge-nf-call-ip6tables = 1
net.ipv4.ip_forward = 1
EOF

cat /etc/sysctl.d/99-kubernetes.conf
sudo sysctl -p /etc/sysctl.d/99-kubernetes.conf
sysctl net.bridge.bridge-nf-call-iptables net.bridge.bridge-nf-call-ip6tables net.ipv4.ip_forward
```

ブリッジを通るIPv4・IPv6通信のフィルタリングと、IPv4パケットの転送を有効にする。設定ファイルへ保存したあと、`sysctl -p` でそのファイルを現在のOSへ適用する。確認時は3項目すべてが `1` を返すこと。

**再起動後の確認**

各VMで再起動前のboot IDを控え、ゲストOS内から再起動する。

```bash
cat /proc/sys/kernel/random/boot_id
sudo systemctl reboot
```

SSH切断後、同じ予約IPへ再接続し、以下を実行する。

```bash
hostname
cat /proc/sys/kernel/random/boot_id
swapon --show
free -h
lsmod | grep -E '^(overlay|br_netfilter|bridge)\s'
sysctl net.bridge.bridge-nf-call-iptables net.bridge.bridge-nf-call-ip6tables net.ipv4.ip_forward
systemctl status systemd-modules-load --no-pager
systemctl status systemd-sysctl --no-pager
```

完了条件は、両VMでboot IDが変わり、同じ予約IPへ接続でき、swap合計が0B、モジュールが読み込み済み、sysctlの3項目がすべて `1` であること。起動時に設定を読み込む2サービスは `active (exited)` かつ終了ステータスが成功であればよい。

**2026-12-01の確認結果**

- ユーザー操作は両VMの `/home/tkmt/.bash_history` で確認。履歴には実行結果や各コマンドの日時が残っていないため、Codexが現在の設定・ファイル更新時刻・起動履歴を読み取り専用で照合した。
- 設定ファイルの最終更新後、CP-1は22:17 JST、Worker-1は22:19 JSTに起動。前回と異なるboot IDをjournalで確認し、両VMへ予約IPでSSH接続できた。
- 再起動後も両VMのswapは0Bで、fstabにswap登録なし、swap unitもなし。`overlay`・`br_netfilter`・`bridge` は読み込み済み、sysctlの3項目はすべて `1`。
- `systemd-modules-load`・`systemd-sysctl` は両VMで `active (exited)`、`Result=success`、`ExecMainStatus=0`。①OS設定の完了条件を満たした。containerdとKubernetesツールの導入は別途確認するため、T-066全体は未完了。
- ホストの保存済み `~/.bash_history` は当初00:17 JST更新だったが、ユーザーの履歴保存後、22:31 JST更新のファイルで両VMの起動・SSH接続とCP-1への再起動要求を追加確認した。操作時間帯の21:45〜22:15はユーザー申告であり、個々のコマンドの日時は履歴から確定できない。`logs/user-shell/` に今回分の記録はない。
- ユーザー依頼によりCodexがOS設定のみをAnsible化。ansible-core 2.16.3で構文チェック成功、両VMの `--check --diff` は `changed=0 unreachable=0 failed=0`。実適用・再適用と未設定VMからの構築は未検証。VMの設定変更や再起動は実行していない。

### 4 Control Plane初期化

- `kubeadm init` のPod CIDRは、選んだCNIの前提に合わせる。Calicoの既定 (`192.168.0.0/16`) は自宅LANと重なるため、使う場合は明示的に変更する。
- 出力される `kubeadm join` コマンドには有効期限付きのトークンが含まれる。Gitやドキュメントに貼らない。期限が切れたら `kubeadm token create --print-join-command` で再発行する。
- `/etc/kubernetes/admin.conf` は管理者権限の認証情報。ホストへコピーして使う場合も、Gitに含めない。

### 5 Worker参加

- 参加後、`kubectl get nodes -o wide` で内部IPとバージョンを確認する。
- 分散配置の確認は、レプリカ数を2以上にしたDeploymentを作り、`kubectl get pods -o wide` でNODE列を見る。

### 6〜7 イメージの準備とデプロイ

- コンテナのビルドは、`apps/web/README.md` の手順 (`docker build`) を使う。ローカルでの起動確認は完了済み (`recipe-web:v1.2.0`)。
- イメージを各ノードへ渡す方法は、シンプルなものを選ぶ。
  - `docker save` → 各ノードへ転送 → `ctr -n k8s.io images import`
  - ローカルレジストリ
- タグは `latest` を避け、バージョンを明示する。`imagePullPolicy` との関係に注意する。
- マニフェストは `base/` に共通部分、`overlays/local/` にローカル固有の差分を置く (Kustomize)。適用前に `kubectl apply --dry-run=server` と `kubectl diff` で確認する。
- 本番 (GKE) は `overlays/prod/` で別に扱う。ローカルと本番の差はブランチではなくoverlayで管理する。
- 信頼性の観点で、`readinessProbe` / `livenessProbe` とリソースの `requests` / `limits` を設定する。

### 8 外部からの確認

- 初期は `NodePort` が簡単。VMのNATは自宅LANからは見えない設計なので、**確認はホストから行う**。
- 本番はGKE Ingress (`gce`) を使う方針のため、ローカルでIngress Controllerを入れるかは別途判断する。

## 対象外 (後続タスク)

- PostgreSQLの配置とDBマイグレーション。
- Control Planeの冗長化 (今回は1台。ホスト停止時は両ノードが停止する)。
- Prometheus / Grafanaなどの監視。ローカルでは当面 `kubectl logs` を基本とする。
- GKE本番へのデプロイ、CI/CDからの自動デプロイ。

## 環境を変更する操作の扱い

`terraform apply`、`kubectl apply`、DBマイグレーションなどの環境変更は、実行前に対象 (`kubectl config current-context`) と差分を確認する。AGENTS.mdの方針に従い、環境を変更する操作は事前承認を得てから実行する。

## 更新の目安

- 各段階が完了したら、完了条件を確認し、WBSと `STATUS.md` を更新する。
- 具体的な手順やコマンドが固まった段階で、本書に追記するか、`docs/runbooks/` に切り出す。

## 参考資料

- [OpenSSH：ssh-keygen](https://man.openbsd.org/ssh-keygen)
- [cloud-init：user-dataの検証](https://docs.cloud-init.io/en/latest/howto/debug_user_data.html)
- [cloud-init：NoCloud形式の設定ディスク](https://docs.cloud-init.io/en/latest/reference/datasources/nocloud.html)
- [Ubuntu：cloud-localds](https://manpages.ubuntu.com/manpages/noble/man1/cloud-localds.1.html)
- [libvirt：ストレージプールXML](https://libvirt.org/formatstorage.html)
- [libvirt：virshのプール管理コマンド](https://libvirt.org/manpages/virsh.html#storage-pool-commands)
- [Ubuntu：Noble cloud image配布元](https://cloud-images.ubuntu.com/noble/current/)
- [QEMU：qemu-imgのinfo・resize](https://www.qemu.org/docs/master/tools/qemu-img.html)
