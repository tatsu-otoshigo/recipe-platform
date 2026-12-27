# ローカルKubernetes環境・kubeadm構築手順

更新日：2026-12-06

## 目次

- [目的と現在の状態](#目的と現在の状態)
- [ホストの情報](#ホストの情報)
- [VM構成](#vm構成)
- [再構築用のOS・パッケージ・バージョン一覧](#再構築用のosパッケージバージョン一覧)
- [Ansibleによる再構築](#ansibleによる再構築)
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
    - [3.2 containerd導入・設定（各VMで手作業）](#32-containerd導入設定各vmで手作業)
    - [3.3 Kubernetesツール導入・更新固定（各VMで手作業）](#33-kubernetesツール導入更新固定各vmで手作業)
  - [4 Control Plane初期化](#4-control-plane初期化)
    - [4.1 cp-1を初期化する](#41-cp-1を初期化する)
    - [4.2 cp-1の一般ユーザーでkubectlを設定する](#42-cp-1の一般ユーザーでkubectlを設定する)
    - [4.3 Flannelを導入する](#43-flannelを導入する)
  - [5 Worker参加](#5-worker参加)
    - [5.1 Pod間通信・Service・DNSを検証する](#51-pod間通信servicednsを検証する)
  - [6〜7 イメージの準備とデプロイ](#67-イメージの準備とデプロイ)
  - [8 外部からの確認](#8-外部からの確認)
- [対象外 (後続タスク)](#対象外-後続タスク)
- [クラスタのバックアップと復元](#クラスタのバックアップと復元)
- [環境を変更する操作の扱い](#環境を変更する操作の扱い)
- [更新の目安](#更新の目安)
- [参考資料](#参考資料)

## 目的と現在の状態

既存の2台にGPUワーカーを追加する場合は [Worker-2の構築と推論実習](worker-2-gpu.md) を参照する。

開発PC上のVMにkubeadmでControl Plane 1台・Worker 1台のKubernetesクラスタを構築し、`apps/web`（Next.js）のコンテナをデプロイする。ホストのブラウザからトップページを表示することをゴールとする。後からWorkerを追加し、ノード参加やPodの分散配置も検証する。

本書にホスト・VM・ネットワークの環境情報と再構築手順をまとめる。基本方針は [概要設計](../overview.md) に従い、VM・ネットワーク定義は [infra/libvirt](../../infra/libvirt/README.md) で管理する。2026-11-29のユーザー操作ログで、Ubuntu cloud imageのチェックサム一致と、2台分の仮想ディスクの30GiBへの拡張・所有者・権限設定を確認した。2026-12-06に手作業でのクラスタ構築とPod間・Service・DNS通信を確認済み。前提準備とクラスタ構築はWBSのT-066〜T-068に対応する。Ansibleによる新規VMからの構築は未検証。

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

合計は4 vCPU・8GiB・60GiB。ホストにメモリ約22GiBを残す割り当てだが、ホストOSや開発ツールもその領域を使う。ソフトウェアの確認済みバージョンは次の一覧を参照する。

ログインは一般ユーザーのSSH鍵認証とし、パスワードなしsudoを許可する。OSホスト名はKubernetes用に小文字とする。

アプリはポート3000を使用し、Kubernetesマニフェストは `platform/kubernetes/base/` と `overlays/local/` に配置する方針。

## 再構築用のOS・パッケージ・バージョン一覧

2026-12-06に実環境を読み取り確認した値。OSに入っている全パッケージの一覧ではなく、今回のクラスタ構築に関係する主要な構成要素を示す。IaCの固定値の正本は [環境別変数](../../infra/ansible/inventories/local/group_vars/kubernetes_nodes.yml)。秘密情報の実値は記載しない。

| 対象 | 確認したバージョン・設定 | IaCでの扱い |
|---|---|---|
| ノードOS | Ubuntu 24.04.5 LTS、amd64（両VM） | Ubuntu 24.04 amd64を前提として検査。OS導入は既存libvirt/cloud-init手順を利用 |
| カーネル | `6.8.0-151-generic`（両VM） | 参照値。Ansibleでは更新・固定しない |
| containerd | パッケージ `2.2.1-0ubuntu1~24.04.4`（両VM） | バージョン指定・hold、設定形式v3、CRI有効、SystemdCgroup=true |
| runc | パッケージ `1.3.4-0ubuntu1~24.04.1`（両VM） | バージョン指定・hold |
| kubeadm | `v1.37.3`、パッケージ `1.37.3-1.1`（両VM） | バージョン指定・hold |
| kubelet | `v1.37.3`、パッケージ `1.37.3-1.1`（両VM） | バージョン指定・hold、systemd cgroup |
| kubectl | `v1.37.3`、パッケージ `1.37.3-1.1`（両VM） | バージョン指定・hold |
| kubernetes-cni | パッケージ `1.9.1-1.1`（両VM） | 基本CNIバイナリをバージョン指定・hold |
| Flannel | `v0.28.11` | 公式マニフェストをGit管理、SHA-256確認、VXLAN |
| Flannel CNI plugin | `v1.10.0-flannel1` | 固定したFlannelマニフェスト内のイメージ指定を使用 |
| kubeadm設定API | `kubeadm.k8s.io/v1beta4` | InitConfiguration・ClusterConfiguration・JoinConfiguration |
| Ansible実行環境 | ansible-core `2.16.3`（ホスト） | 構文・チェックモード検証に使用。追加コレクション不要 |

補助パッケージの参照値（cp-1で確認）：

| パッケージ | バージョン | IaCでの扱い |
|---|---|---|
| ca-certificates | `20261130ubuntu0.24.04.1` | 未導入なら導入。バージョン固定しない |
| curl | `8.5.0-2ubuntu10.16` | 未導入なら導入。バージョン固定しない |
| gpg | `2.4.4-2ubuntu17.6` | 未導入なら導入。手作業手順でも利用。バージョン固定しない |
| openssl | `3.0.13-0ubuntu3.18` | 未導入なら導入。CA公開鍵ハッシュ算出に使用。バージョン固定しない |
| iptables | `1.8.10-3ubuntu2` | 未導入なら導入。バージョン固定しない |

Kubernetesイメージの参照値：

| 用途 | イメージ |
|---|---|
| API Server | `registry.k8s.io/kube-apiserver:v1.37.3` |
| Controller Manager | `registry.k8s.io/kube-controller-manager:v1.37.3` |
| Scheduler | `registry.k8s.io/kube-scheduler:v1.37.3` |
| kube-proxy | `registry.k8s.io/kube-proxy:v1.37.3` |
| CoreDNS | `registry.k8s.io/coredns/coredns:v1.14.6` |
| etcd | `registry.k8s.io/etcd:3.7.0-0` |
| containerdのPod sandbox設定 | `registry.k8s.io/pause:3.10.1` |
| kubeadmの期待するsandboxイメージ | `registry.k8s.io/pause:3.10.2` |
| 通信検証用 | `nginx:1.28`、`busybox:1.37` |

containerdのsandbox設定は今回の実環境に合わせて `3.10.1` を再現する。kubeadmの期待値 `3.10.2` とは異なり、初期化時に警告対象となり得る。変更する場合は環境別変数 `sandbox_image` を変更して別途検証する。検証用イメージはマイナータグであり、同一内容まで保証する場合はdigest固定が必要。

OSの `current` イメージやAPTリポジトリは更新される。OSを同一内容で再現するには、検証済みcloud imageと対応するSHA256SUMSをリポジトリ外に保管する。主要パッケージも取得元から削除される可能性があるため、固定バージョンの存在だけで将来の再現性を保証しない。OS全体・補助パッケージまで同一バイト列を再現することは今回の対象外。

## Ansibleによる再構築

目的は、SSH接続可能なUbuntu VMから同じ構成のクラスタを新規構築すること。VM作成は既存の [libvirt定義](../../infra/libvirt/README.md) と本書の「2 VM作成」を再利用し、既存の [OS設定Playbook](../../infra/ansible/playbooks/os-setup.yml) を拡張した。クラスタの復元は [etcdの手順](kubeadm-etcd-recovery.md) を参照する。

- 構築入口：[site.yml](../../infra/ansible/playbooks/site.yml)。事前確認→OS設定→runtime・パッケージ→初期化・Flannel→Worker参加・Ready確認。
- 通信検証：[verify.yml](../../infra/ansible/playbooks/verify.yml)。cp-1と最初のWorkerへ検証Podを置き、Pod IP・Service IP・DNS名でHTTP取得を確認する。
- 別環境では `inventories/local/` をコピーし、ホスト名・IP・SSH接続先・CIDRを変更する。共通Playbookをコピーしない。詳細な前提・制約・実行方法は [Ansible README](../../infra/ansible/README.md#クラスタ全体の再構築) を参照。
- Worker参加用トークンはコード・inventoryへ記載しない。実行時に有効期限10分で発行し、JoinConfigurationをstdinで渡して、成功・失敗にかかわらず削除を試みる。Ansibleの該当タスクは `no_log` でログ出力を抑制する。
- kubeconfig・秘密鍵はホストへ回収せず、Gitにも含めない。

**実行場所：ホストのリポジトリルート。** まず対象と差分を確認する。

```bash
ansible-inventory -i infra/ansible/inventories/local/hosts.yml --graph
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --syntax-check
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/verify.yml --syntax-check
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/preflight.yml --check
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --check --diff
```

対象と差分を確認し、環境変更の承認を得た後に適用する。初期導入であり、既存クラスタのアップグレード・自動resetは行わない。

```bash
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --diff
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/verify.yml
```

完了条件は、新規VMで両ノードReady、Flannel・CoreDNSのrollout成功、3経路でHTTP取得とDNS解決が成功し、構築Playbook再実行時に不要な変更がないこと。

2026-12-06時点ではコード作成・構文検証・既存VMでのチェックモードまで実施済み。kubeadmのinit・ダミートークンを使うjoin設定は `kubeadm config validate` に成功した。containerdの最小設定も実効値が現環境と一致することを確認した。Flannelと検証用Pod・Serviceはserver dry-runに成功し、Flannelは既存状態と `unchanged` だった。重複CIDR指定時には変更前に停止することも確認した。新規VMへの実適用・自動参加・通信検証Playbookの実適用・再適用の冪等性は未検証。既存クラスタは変更していない。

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

2026-12-06に、今回の小規模な学習用クラスタに合わせて次のIPv4 CIDRを採用することを決定した。クラスタへの設定は未実施。CNIは構築完了を優先し、Flannel（VXLAN方式）を採用する。

| 用途 | 確定CIDR | アドレス範囲 | 選定理由 |
|---|---|---|---|
| Pod | `10.244.0.0/20` | `10.244.0.0`〜`10.244.15.255`（4,096アドレス） | 現在の2ノードに加え、ノード追加の余裕を持たせる |
| Service | `10.96.0.0/22` | `10.96.0.0`〜`10.96.3.255`（1,024アドレス） | 今回のアプリ・学習用途に余裕を確保し、kubeadm既定の `/12` より範囲を絞る |

Pod用はPodに割り当てるIPの範囲、Service用はServiceのClusterIPに割り当てる範囲とする。アドレス総数は、実際に起動できるPod数や作成できるService数を表すものではない。

ノードごとにPod用の `/24` を割り当てる方式では、`10.244.0.0/20` から `10.244.0.0/24`〜`10.244.15.0/24` の16ブロックを切り出せる。Control Planeを含めて16ノード分となる。割り当て方式・ノード単位のサイズはCNI選定時に確認する。

2026-12-06にホスト・cp-1・worker-1のIPv4経路を読み取り確認した。上記CIDR同士、および確認済みの自宅LAN `192.168.0.0/24`、VM用 `192.168.122.0/24`、Docker用 `172.17.0.0/16` との重複はない。未接続のVPN等の範囲は未確認のため、利用予定がある場合は初期化前に追加確認する。

Pod用・Service用CIDRはlibvirtのXMLには設定せず、Kubernetes初期化時に指定し、Pod用は選んだCNIの設定とも整合させる。クラスタ構築後は変更しにくいため、初期化前に設定値を確認する。

#### CNIの選定

- 構築の完了を優先し、Pod間通信を主目的とするFlannelを採用する。通信方式はVXLAN、Serviceの通信処理にはkube-proxyを使用する。
- 導入前にリリースの対応条件と両VMの前提（CNIプラグイン、カーネルモジュール、ノード間のVXLAN通信）を確認し、使用バージョンを固定する。バージョンは未選定。
- Flannelのネットワーク設定も、確定したPod CIDR `10.244.0.0/20` に合わせる。公式マニフェストの既定値をそのまま適用しない。
- Flannel単体ではNetworkPolicyによる通信制御は提供しない。今回はクラスタ構築とアプリの稼働を優先し、通信制御は後続で検討する。
- Datadog・New Relic等による監視は、クラスタ構築後に別途選定する。Ciliumの採用を前提としない。

参考：[Flannel公式](https://github.com/flannel-io/flannel)。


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
- 学習のため、当面は各VMで手作業を行い、この節に手順を記録する。OS設定は [Ansible](../../infra/ansible/README.md) も用意済みだが、containerdの導入・設定はまだAnsible化していない。
- kubeadm / kubelet / kubectlは公式のaptリポジトリから導入し、意図しない自動更新を防ぐためバージョンを固定 (`apt-mark hold`) する。

#### 3.1 OS設定（両VMで実行）

以下はCP-1・Worker-1の**それぞれにSSH接続し、各VM内で実行する**。共通のコマンドは1回だけ記載する。ホストOSの設定は変更しない。

この節のコマンドは初回に手動設定した内容の記録。自動化する場合は [OS設定用Playbook](../../infra/ansible/playbooks/os-setup.yml) と [実行手順](../../infra/ansible/README.md) を参照する。Ansibleの対象はswap・カーネルモジュール・sysctlのみで、再起動は別途実施する。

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

**kubectlのエイリアス・Bash補完（2026-12-06追加）**

目的は、対話操作で入力を短縮し、kubectlのサブコマンド・引数をTabで補完すること。ホスト上のリポジトリルートから次を実行する。`--tags shell` により、swap・sysctl・クラスタには変更を加えず、bash-completionとSSHユーザーの `.bashrc` だけを管理する。

```bash
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --syntax-check
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --tags shell --check --diff
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --tags shell --diff
# 再適用でchanged=0・failed=0を確認する。
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --tags shell
```

対象VMへ新しくSSH接続するか、既存のBashで次を実行する。

```bash
source ~/.bashrc
alias k kgn kgpa kctx
complete -p kubectl k
```

4つのエイリアスが表示され、kubectlとkに `__start_kubectl` の補完が登録されることを確認する。`k ge` と入力してTabを押すと `get` に補完される。Pod名等の動的な候補取得には、別途そのユーザーのkubeconfigとAPIアクセス権限が必要。補完設定のために管理用kubeconfigをWorkerへ配布しない。

Codexがホスト・cp-1・worker-1の `tkmt` ユーザーへ反映し、対話Bashの定義と補完候補を確認済み。両VMの再適用は `ok=4 changed=0 unreachable=0 failed=0`。設定内容の正本は [kubectl-shell.bash](../../infra/ansible/playbooks/files/kubectl-shell.bash)。ホストには同じ内容を `.bashrc` の管理ブロックへ反映した。

#### 3.2 containerd導入・設定（各VMで手作業）

目的は、Kubernetesがコンテナの起動・停止を依頼するランタイムを用意すること。導入前の確認、パッケージ導入、設定、サービス起動、再起動後の確認の順に進める。

Worker-1の保存済みBash履歴を基に、入力ミス・重複を除いて整理した。以下は**対象VMへSSH接続して、VM内で実行する**。2026-12-05時点で確認済みなのはWorker-1のみ。設定済みVMで既定設定の生成を繰り返すと変更内容が消えるため、再確認だけなら末尾の確認コマンドを使う。

**接続先・導入前の状態確認**

```bash
hostname
command -v containerd
systemctl is-active containerd
apt-cache policy containerd
ls -l /etc/containerd/ 2>&1
```

`hostname` が対象VM名であることを確認する。未導入なら実行ファイルや設定ディレクトリがなく、サービスが見つからない場合がある。既に導入されている場合は、バージョンと設定内容を先に確認する。

**Ubuntuのaptパッケージを導入する**

```bash
sudo apt-get update
sudo apt-get install -y containerd
containerd --version
systemctl is-active containerd
```

Worker-1ではUbuntuの `noble-updates/main` から `containerd 2.2.1-0ubuntu1~24.04.4` と依存パッケージ `runc 1.3.4-0ubuntu1~24.04.1` が導入された。これは実績値であり、このコマンドが将来も同じバージョンを導入するとは限らない。

**既存設定の退避と既定設定の生成（初回設定時）**

```bash
if [ -f /etc/containerd/config.toml ]; then
  sudo cp -a /etc/containerd/config.toml "/etc/containerd/config.toml.bak-$(date +%Y%m%d%H%M%S)"
fi
sudo mkdir -p /etc/containerd
containerd config default | sudo tee /etc/containerd/config.toml > /dev/null
```

バックアップは、履歴の日付のみの名前を秒まで含む名前へ補正した。実施済みバックアップの存在は今回確認できていない。履歴の `[ -f ... ] &` はバックグラウンド実行であり、直後の `echo $?` ではファイルの有無を判定できない。条件に応じてコピーするには上の `if`、または `[ -f ... ] && sudo cp ...` を使う。

**systemdによるcgroup管理を有効にする**

```bash
grep -n 'SystemdCgroup' /etc/containerd/config.toml
sudo sed -i 's/SystemdCgroup = false/SystemdCgroup = true/' /etc/containerd/config.toml
grep -n 'SystemdCgroup' /etc/containerd/config.toml
```

最後の表示が `SystemdCgroup = true` であることを確認する。`sed` は置換対象がなくても成功終了するため、実行後の表示で判断する。この設定はコンテナのCPU・メモリなどの管理をsystemdに合わせるためのもの。後で導入するkubelet側も整合させる。

Worker-1はcontainerd 2.xで、生成された設定は `version = 3`。対象の設定は `[plugins.'io.containerd.cri.v1.runtime'.containerd.runtimes.runc.options]` 内にある。別バージョンでは設定構造が異なることがあるため、既存設定を確認してから変更する。

**サービスへの反映・自動起動設定**

```bash
sudo systemctl restart containerd
sudo systemctl enable containerd
systemctl is-active containerd
systemctl is-enabled containerd
sudo ctr version
```

期待する結果は順に `active`、`enabled`、`Client` と `Server` 両方のバージョン表示。設定反映のための再起動はcontainerdサービスが対象で、VMの再起動は次の永続性確認として行う。

**VM再起動後の確認**

```bash
cat /proc/sys/kernel/random/boot_id
sudo reboot
```

同じ予約IPへSSHで再接続し、以下を確認する。

```bash
hostname
cat /proc/sys/kernel/random/boot_id
systemctl is-active containerd
systemctl is-enabled containerd
sudo ctr version
sudo ctr plugins ls | grep -E 'TYPE|cri'
sudo containerd config dump | grep -E 'version =|disabled_plugins|SystemdCgroup'
sudo journalctl -u containerd -b --no-pager -n 30
```

完了条件は、boot IDが変わり、予約IPへ再接続でき、containerdが `active`・`enabled`、Client / Serverのバージョンが表示され、CRI関連プラグインが `ok`、実効設定の `SystemdCgroup = true` が確認できること。プラグインと実効設定の確認は、今回Codexが追加で行った読み取り検証を手順へ補ったもの。

**2026-12-05の確認結果（Worker-1のみ）**

- ユーザー操作は `/home/tkmt/.bash_history`、導入結果はapt履歴、現在の設定・稼働はCodexの読み取り検証で確認。Bash履歴にはコマンドの日時・出力・終了コードがないため、履歴だけで各操作の成功は判定していない。
- apt履歴では2026-12-03 14:27 UTC（23:27 JST）にユーザー `tkmt` がcontainerdを導入。設定ファイルの最終更新は12月5日01:00 JST、現在のVM起動は同01:02 JSTで、設定保存後の再起動を確認した。今回の作業では再起動前のboot ID比較記録はない。
- 再起動後も `192.168.122.11` へSSH接続でき、containerdは `active`・`enabled`、`ExecMainStatus=0`。Client / Serverはともに `2.2.1`。
- CRIの `images`・`runtime`・`grpc.v1 cri` はすべて `ok`。設定ダンプは `version = 3`、`disabled_plugins = []`、`SystemdCgroup = true`。
- 起動ログには `/etc/cni/net.d` のネットワーク設定がない旨のエラーがある。CNIは後続のクラスタ構築段階で導入するため、現時点ではPodネットワークの利用まで確認したことにはならない。`crictl` によるCRI API呼び出し、コンテナ・Podの起動は未検証。
- CP-1のcontainerd設定は今回未確認。Kubernetesツール導入も残っているため、T-066全体は進行中。CodexはVMの設定変更・サービス再起動・VM再起動を行っていない。

#### 3.3 Kubernetesツール導入・更新固定（各VMで手作業）

目的は、クラスタ構築・ノードでのPod管理・API操作に使うツールを揃えること。

| ツール | 役割 |
|---|---|
| kubeadm | クラスタの初期化・ノード参加を行う |
| kubelet | 各ノードでPodの実行を管理し、containerdへ依頼する |
| kubectl | Kubernetes APIへ操作・確認を依頼する |

以下は**CP-1・Worker-1それぞれにSSH接続し、VM内で実行する**。ホストOSには導入しない。2026-12-06の両VMの保存済みBash履歴を基に、入力ミス・重複を除いて整理した。パッケージ一覧の更新など、再利用に必要な前提操作と説明を補っているため、履歴の逐語的な転記ではない。設定済みVMでリポジトリ登録や導入を繰り返す必要はなく、再確認だけなら末尾の確認コマンドを使う。

**接続先・導入前の状態確認**

```bash
hostname
command -v kubeadm kubelet kubectl
ls -l /etc/apt/sources.list.d/kubernetes.list \
  /etc/apt/keyrings/kubernetes-apt-keyring.gpg
```

`hostname` が対象VM名であることを確認する。未導入ならコマンドやファイルが見つからない場合がある。既存のリポジトリ設定・鍵ファイルがある場合は、内容を確認し、変更前に退避する。以下のリポジトリ登録は同名ファイルを上書きする。

**前提パッケージと鍵の保存先を準備する**

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gpg
sudo install -d -m 0755 /etc/apt/keyrings
```

Worker-1では `apt-transport-https` も指定して導入していた。ここではUbuntu 24.04での共通手順として上記に整理する。

**公式署名鍵とv1.37系のaptリポジトリを登録する**

```bash
curl -fsSL https://pkgs.k8s.io/core:/stable:/v1.37/deb/Release.key \
  | sudo gpg --dearmor -o /etc/apt/keyrings/kubernetes-apt-keyring.gpg
sudo chmod 644 /etc/apt/keyrings/kubernetes-apt-keyring.gpg

echo 'deb [signed-by=/etc/apt/keyrings/kubernetes-apt-keyring.gpg] https://pkgs.k8s.io/core:/stable:/v1.37/deb/ /' \
  | sudo tee /etc/apt/sources.list.d/kubernetes.list
```

署名鍵はaptによるパッケージの署名検証に使う。`signed-by` で、このリポジトリに使う鍵を指定する。Worker-1の履歴では `gpg --dearmor --yes` を使った重複実行があったが、共通手順は初回登録用に整理し、確認なしの鍵上書きは含めていない。

**候補バージョンを確認し、両VMへ同じバージョンを導入する**

```bash
sudo apt-get update
apt-cache policy kubeadm kubelet kubectl
```

2026-12-06の確認時点で、両VMの導入バージョンは `1.37.3-1.1`。CP-1では変数、Worker-1ではバージョンの直接指定を使用していた。以下は変数に統一した再利用用の手順。将来の再構築では、3パッケージに共通するバージョンが取得可能か確認し、両VMで同じ値を使う。

```bash
k8s_package_version='1.37.3-1.1'
sudo apt-get install \
  kubeadm="$k8s_package_version" \
  kubelet="$k8s_package_version" \
  kubectl="$k8s_package_version"
sudo apt-mark hold kubeadm kubelet kubectl
```

`hold` は通常のapt更新で意図せずバージョンが変わるのを防ぐ。セキュリティ更新も自動では入らなくなるため、今後は計画したアップグレード作業として更新する。

**導入・更新固定の確認**

```bash
kubeadm version -o short
kubelet --version
kubectl version --client
dpkg-query -W kubeadm kubelet kubectl
apt-mark showhold
```

完了条件は、両VMの3ツールが同じKubernetesバージョンを表示し、`dpkg-query` が指定したパッケージバージョンを表示し、`apt-mark showhold` に3パッケージすべてが表示されること。クラスタ初期化前なので、kubeletの `active` やAPIへの接続成功はこの段階の完了条件に含めない。

**2026-12-06の確認結果**

- ユーザーが両VMに導入し、CodexがSSHで読み取り検証。3ツールは両VMとも `v1.37.3`、パッケージは `1.37.3-1.1`、3パッケージともhold済み。
- CP-1は変数を使った導入・更新固定・バージョン確認、Worker-1はバージョンを直接指定した導入・更新固定・`dpkg-query` の操作を保存済みBash履歴で確認した。履歴だけで成功とは判定せず、現在の導入状態と照合した。
- 両VMのcontainerd・OS前提設定も確認し、T-066を完了とした。クラスタ初期化・CNI導入・Worker参加・Pod起動は後続作業。CodexはVMの設定変更やパッケージ導入を代行していない。

参考：[Kubernetes公式のkubeadm導入手順](https://kubernetes.io/docs/setup/production-environment/tools/kubeadm/install-kubeadm/)。

### 4 Control Plane初期化

目的は、cp-1でKubernetesの管理機能を起動し、FlannelでPod間通信を利用できる状態にすること。ノード前提準備を終えたVMに対する初回構築手順であり、構築済みクラスタへ `kubeadm init` を再実行しない。

#### 4.1 cp-1を初期化する

**実行場所：cp-1。** `hostname` とIPを確認してから初期化する。

```bash
hostname
ip -4 addr show

sudo kubeadm init \
  --kubernetes-version=v1.37.3 \
  --apiserver-advertise-address=192.168.122.10 \
  --pod-network-cidr=10.244.0.0/20 \
  --service-cidr=10.96.0.0/22 \
  --cri-socket=unix:///run/containerd/containerd.sock
```

`Your Kubernetes control-plane has initialized successfully!` が表示されることを確認する。失敗した場合はエラーを確認し、安易に再実行やリセットをしない。

- Pod CIDR・Service CIDRはネットワーク方針と一致させる。今回の環境では、これらを変更する場合は再構築する方針。Kubernetesのバージョンは、構築後に所定のアップグレード手順で更新できる。
- 出力される `kubeadm join` コマンドはWorker参加に使う。有効期限付きトークンを含むため、Git・ドキュメント・チャットへ貼らない。

#### 4.2 cp-1の一般ユーザーでkubectlを設定する

**実行場所：cp-1の一般ユーザー（tkmt）。ホスト側の設定ではない。** kubectlが接続先と管理者認証情報を参照できるようにする。

初回設定用の手順。既存の `$HOME/.kube/config` がある場合は上書き前に内容・用途を確認し、別ファイルで扱うかバックアップする。

```bash
mkdir -p "$HOME/.kube"
sudo cp /etc/kubernetes/admin.conf "$HOME/.kube/config"
sudo chown "$(id -u):$(id -g)" "$HOME/.kube/config"
chmod 600 "$HOME/.kube/config"

kubectl config current-context
kubectl get nodes
```

この時点ではCNI未導入のため `NotReady` でも想定どおり。`/etc/kubernetes/admin.conf` と `$HOME/.kube/config` は管理者認証情報なのでGitに含めない。ホストからのkubectl操作設定は別途行う。

#### 4.3 Flannelを導入する

**実行場所：cp-1。** 今回確認したリリース `v0.28.11` に固定し、適用するマニフェストを取得する。

```bash
mkdir -p "$HOME/k8s-setup"
cd "$HOME/k8s-setup"

curl -fL \
  https://github.com/flannel-io/flannel/releases/download/v0.28.11/kube-flannel.yml \
  -o kube-flannel.original.yml
cp kube-flannel.original.yml kube-flannel.yml
```

`kube-flannel.yml` をエディタで開き、ConfigMapの `net-conf.json` 内にある `Network` を `10.244.0.0/16` から次の値に変更する。Backendは `vxlan` のままとする。

```json
"Network": "10.244.0.0/20"
```

差分が意図したCIDRの変更だけであることを確認する。`diff` の終了コード1は差分があることを表す。

```bash
diff -u kube-flannel.original.yml kube-flannel.yml
kubectl config current-context
```

初回はNamespaceを先に作成する。server dry-runでは、同じファイル内のNamespaceも永続化されず、後続のConfigMap・DaemonSetの検証が `namespaces "kube-flannel" not found` になるため。Namespaceが既に存在する場合は作成を省く。

```bash
kubectl create namespace kube-flannel
kubectl apply --dry-run=server -f kube-flannel.yml
```

検証でエラーがないことを確認して適用する。先に `create` で作ったNamespaceには、初回applyで `last-applied-configuration` の警告が出ることがある。

```bash
kubectl apply -f kube-flannel.yml

kubectl get nodes
kubectl get pods -A -o wide
kubectl -n kube-flannel rollout status daemonset/kube-flannel-ds --timeout=180s
```

完了条件は、cp-1が `Ready`、Flannel・CoreDNS・Control PlaneのPodがReadyかつ `Running` になること。

**2026-12-06の確認結果**

- ユーザーによる初期化・Flannel導入後、Codexが読み取り確認。cp-1は `Ready`、Control Plane・kube-proxy・CoreDNS・FlannelのPodはすべてReady・Running。
- kubeadm設定はPod `10.244.0.0/20`・Service `10.96.0.0/22`、cp-1への割り当ては `10.244.0.0/24`。Flannelは `v0.28.11`、ネットワークは `10.244.0.0/20`、方式はVXLAN。
- 初回server dry-runでNamespace未作成によるNotFoundが発生したため、上記のNamespace先行作成手順へ修正した。

### 5 Worker参加

目的はworker-1をクラスタへ参加させ、両ノードの稼働とPod CIDRの割り当てを確認すること。

**実行場所：worker-1。** `hostname` が `worker-1` であることを確認し、初期化時に表示された参加コマンドを実行する。次は書式例であり、山括弧の部分は実際の値に置き換える。

```bash
hostname
sudo kubeadm join 192.168.122.10:6443 \
  --token <参加用トークン> \
  --discovery-token-ca-cert-hash sha256:<CA公開鍵のハッシュ>
```

参加用トークンは初期認証に使い、CAハッシュで接続先クラスタを検証する。参加後のkubeletは取得したクライアント証明書を使う。初期トークンの有効期限は既定24時間で、失効しても参加済みノードには影響しない。

トークンが失効した場合は、**cp-1で**次を実行して新しい参加コマンドを取得する。出力にトークンが含まれるためGit等に記録しない。

```bash
sudo kubeadm token create --print-join-command
```

参加後は、**cp-1で**確認する。

```bash
kubectl get nodes -o wide
kubectl get pods -A -o wide
kubectl get nodes \
  -o custom-columns=NAME:.metadata.name,POD-CIDR:.spec.podCIDR
kubectl -n kube-flannel get daemonset kube-flannel-ds
```

完了条件：

- cp-1・worker-1が両方 `Ready` で、内部IP・Kubernetesバージョンが想定どおり。
- Flannelが両ノードでReady・Running、DaemonSetのDESIREDとREADYが2。
- その他システムPodもReady・Running。
- 両ノードに `10.244.0.0/20` 内の異なる `/24` が割り当てられている。

任意で、**cp-1から**Workerの役割ラベルを付ける。`ROLES` の表示用の目印で、ノードの権限やスケジューリング動作はこのラベルだけでは変わらない。初期状態の `ROLES: <none>` も参加失敗ではない。

```bash
kubectl label node worker-1 node-role.kubernetes.io/worker=
kubectl get nodes
```

**2026-12-06の参加確認結果**

- ユーザーによるWorker参加後、cp-1・worker-1とも `Ready`、Kubernetes `v1.37.3` であることをCodexが読み取り確認した。
- Pod CIDRはcp-1が `10.244.0.0/24`、worker-1が `10.244.1.0/24`。Flannel DaemonSetは希望2・Ready2、全システムPodはReady・Running、再起動0回。
- T-067の初期化・Worker参加は完了。役割ラベルの付与結果、ノード間Pod通信・DNS・Service経由通信は未確認。通信検証は後続で行う。

参考：[kubeadm init](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-init/)、[Flannel](https://github.com/flannel-io/flannel)、[kubeadm join](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-join/)。

#### 5.1 Pod間通信・Service・DNSを検証する

目的は、別ノード上のPod間でHTTP通信ができ、ServiceのClusterIPとDNS名でも同じWebページを取得できることを確認すること。**以下はすべてcp-1の一般ユーザーtkmtで実行する。** `kubectl exec` の後のコマンドは、指定したPod内で動く。

**検証用リソースの作成**

検証を分離するNamespaceを作り、Webサーバーをcp-1、クライアントをworker-1へ配置する。初回実行用の手順で、同名のリソースがある場合は既存状態を確認する。

```bash
kubectl config current-context
kubectl create namespace net-check

kubectl -n net-check run net-server \
  --image=nginx:1.28 \
  --labels=app=net-server \
  --overrides='{"spec":{"nodeSelector":{"kubernetes.io/hostname":"cp-1"},"tolerations":[{"key":"node-role.kubernetes.io/control-plane","operator":"Exists","effect":"NoSchedule"}]}}'

kubectl -n net-check run net-client \
  --image=busybox:1.37 \
  --overrides='{"spec":{"nodeSelector":{"kubernetes.io/hostname":"worker-1"}}}' \
  --command -- sleep 86400

kubectl -n net-check wait \
  --for=condition=Ready pod/net-server pod/net-client --timeout=180s
kubectl -n net-check get pods -o wide
```

`nodeSelector` で配置先を指定し、サーバーPodだけにControl PlaneのNoSchedule taintを許容する `tolerations` を付ける。ノード全体のtaintは変更しない。両Podが `1/1 Running` で、異なるノードに配置されていることを確認する。クライアントは24時間後に終了するため、検証はそれまでに行う。

**ノード間Pod通信**

サーバーのPod IPを取得し、worker-1上のクライアントPodからアクセスする。

```bash
server_pod_ip=$(kubectl -n net-check get pod net-server \
  -o jsonpath='{.status.podIP}')
kubectl -n net-check exec net-client -- \
  wget -T 5 -qO- "http://${server_pod_ip}"
```

**Service経由の通信**

サーバーPodを選択するClusterIP Serviceを作る。EndpointSliceの接続先がサーバーのPod IPであることも確認する。

```bash
kubectl -n net-check expose pod net-server \
  --name=net-server --port=80 --target-port=80
kubectl -n net-check get service net-server
kubectl -n net-check get endpointslices \
  -l kubernetes.io/service-name=net-server

server_service_ip=$(kubectl -n net-check get service net-server \
  -o jsonpath='{.spec.clusterIP}')
kubectl -n net-check exec net-client -- \
  wget -T 5 -qO- "http://${server_service_ip}"
```

**DNS名前解決とDNS名経由の通信**

ServiceのDNS名がClusterIPへ解決され、HTTPでもアクセスできることを確認する。

```bash
kubectl -n net-check exec net-client -- \
  nslookup net-server.net-check.svc.cluster.local
kubectl -n net-check exec net-client -- \
  wget -T 5 -qO- http://net-server.net-check.svc.cluster.local
```

完了条件は、Pod IP・Service IP・ServiceのDNS名の3経路で `Welcome to nginx!` を含むHTMLを取得でき、DNSの応答がServiceのClusterIPと一致すること。

**2026-12-06の確認結果**

- ユーザーの完了報告後、Codexが状態参照とHTTP・DNSリクエストで再確認した。リソース作成はユーザー、再確認はCodexによる操作。
- net-serverはcp-1上の `10.244.0.4`、net-clientはworker-1上の `10.244.1.2`。両Podは `1/1 Running`・再起動0回。両ノードはReady、worker-1の役割ラベル表示も `worker` と確認した。
- ServiceのClusterIPは `10.96.2.205`、EndpointSliceの接続先は `10.244.0.4:80`。
- クライアントからPod IP・Service IP・DNS名のすべてでnginxのHTMLを取得できた。DNSサーバーは `10.96.0.10`、ServiceのDNS名は `10.96.2.205` に解決された。
- T-068の完了条件を満たした。今回検証した方向はworker-1のクライアントからcp-1のサーバーへの通信であり、逆方向からの新規接続や外部公開・負荷・障害時の動作は検証対象外。

**レビュー後の片付け（ユーザーが実行）**

検証記録を残した後、検証専用Namespaceとその中のPod・Serviceを削除する。他用途のリソースがないことを先に確認する。削除は2026-12-06のレビュー時点では未実施・未確認。

```bash
kubectl -n net-check get pods,services
kubectl delete namespace net-check
kubectl get namespace net-check
```

最後のコマンドで `NotFound` になれば削除完了。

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

## クラスタのバックアップと復元

- Kubernetesリソースの復元には [etcdのバックアップと復元手順](kubeadm-etcd-recovery.md) を使用する。
- VM全体の復旧には [libvirtのVMバックアップと復元手順](libvirt.md#停止中のcp-1とworker-1をバックアップする) を使用する。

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
