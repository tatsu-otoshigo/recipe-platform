# ローカルKubernetesノードの構成管理

CP-1・Worker-1のOS・ミドルウェア構成をAnsibleで管理する。対象はUbuntu 24.04の2台。

既存のOS設定を拡張し、containerd・Kubernetesツールの固定バージョン導入、kubeadm初期化、Flannel導入、Worker参加までコード化した。通信検証は別Playbookで行う。VM作成・起動・OSイメージの準備は既存の [libvirt定義と手順](../libvirt/README.md) を使う。バックアップ・レストア・アップグレードは対象外。

## ファイル構成

```text
infra/ansible/
├── inventories/local/
│   ├── hosts.yml                     # Control Plane/Worker・IP・SSH接続先
│   └── group_vars/kubernetes_nodes.yml # CIDR・固定バージョン等
├── playbooks/
│   ├── site.yml                      # 構築全体の入口
│   ├── preflight.yml                 # 対象・CIDR・既存バージョン確認
│   ├── os-setup.yml                  # 既存のOS設定
│   ├── node-setup.yml                # runtime・Kubernetesツール
│   ├── kubeadm-cluster.yml           # init・Flannel・join・Ready確認
│   ├── verify.yml                    # Pod・Service・DNS疎通検証
│   ├── templates/                    # containerd・kubeadm・検証リソース
│   └── files/
│       ├── k8s.conf                 # 起動時に読み込むモジュール
│       ├── 99-kubernetes.conf       # 起動時の通信設定
│       └── kube-flannel-v0.28.11.yml # 公式リリースの原本（変更しない）
└── README.md
```

処理を段階ごとのPlaybookに分け、`site.yml` から順に呼び出す。現時点ではrolesや追加コレクションを導入せず、既存の構成を維持する。接続先はinventory、環境別設定値はgroup_vars、適用する設定の書式はtemplates、処理の順序・条件はPlaybookで管理する。

## ファイルの位置づけ一覧

Ansibleはホスト上で実行し、SSH経由でVMを構成する。次の表のパスは `infra/ansible/` からの相対パス。VMを作る既存の `infra/libvirt/` は、Ansible実行前の基盤として引き続き使う。

| ファイル | 位置づけ・役割 | 呼び出し元・適用先 |
|---|---|---|
| [inventories/local/hosts.yml](inventories/local/hosts.yml) | **環境別の接続先一覧**。Control Plane／Workerの分類、ホスト名、IP、SSH設定 | `-i` で指定。既存inventoryを拡張 |
| [inventories/local/group_vars/kubernetes_nodes.yml](inventories/local/group_vars/kubernetes_nodes.yml) | **環境別の設定値**。バージョン・CIDR・イメージ・検証設定 | Ansibleが対象グループの変数として自動読み込み |
| [playbooks/site.yml](playbooks/site.yml) | **クラスタ構築の入口**。下記4段階を順に呼ぶ | ホストから実行。全ノードが対象 |
| [playbooks/preflight.yml](playbooks/preflight.yml) | 変更前の確認。OS・構成・経路・既存設定・バージョンを照合 | `site.yml`の最初。確認だけの単独実行も可能 |
| [playbooks/os-setup.yml](playbooks/os-setup.yml) | OSの前提設定。swap・モジュール・sysctl | `site.yml`。既存Playbookを再利用しVXLANを追加 |
| [playbooks/node-setup.yml](playbooks/node-setup.yml) | containerdとKubernetesツールの導入・設定・更新固定 | `site.yml`。全ノードへ適用 |
| [playbooks/kubeadm-cluster.yml](playbooks/kubeadm-cluster.yml) | 初期化・kubeconfig・Flannel・Worker参加・状態確認 | `site.yml`。Control Plane→Worker→Control Planeの順 |
| [playbooks/verify.yml](playbooks/verify.yml) | **構築後の通信検証の入口**。検証Pod・Serviceを作り、HTTPとDNSを確認 | 構築後にホストから別途実行。操作先はControl Plane |
| [playbooks/templates/containerd.toml.j2](playbooks/templates/containerd.toml.j2) | containerd設定のひな形。CRI・cgroup・sandboxイメージ | `node-setup.yml`→各ノードの `/etc/containerd/config.toml` |
| [playbooks/templates/kubeadm-init.yml.j2](playbooks/templates/kubeadm-init.yml.j2) | 初期化設定のひな形。API接続先・CIDR・バージョン | `kubeadm-cluster.yml`→Control Planeの `/etc/kubernetes/kubeadm-init.yml` |
| [playbooks/templates/kubeadm-join.yml.j2](playbooks/templates/kubeadm-join.yml.j2) | **実行時のみ使う参加設定**。短命トークンを埋め込む | `kubeadm-cluster.yml`→Workerのkubeadm標準入力。ファイル保存しない |
| [playbooks/templates/net-check.yml.j2](playbooks/templates/net-check.yml.j2) | 検証Namespace・2つのPod・Serviceのひな形 | `verify.yml`→Control Planeの `/etc/kubernetes/net-check-iac.yml` |
| [playbooks/files/k8s.conf](playbooks/files/k8s.conf) | カーネルモジュールの固定設定。既存ファイルを拡張 | `os-setup.yml`→各ノードの `/etc/modules-load.d/k8s.conf` |
| [playbooks/files/99-kubernetes.conf](playbooks/files/99-kubernetes.conf) | IP転送等の固定設定。既存ファイルを再利用 | `os-setup.yml`→各ノードの `/etc/sysctl.d/99-kubernetes.conf` |
| [playbooks/files/kube-flannel-v0.28.11.yml](playbooks/files/kube-flannel-v0.28.11.yml) | **公式リリースの原本**。内容・SHA-256を固定し、直接編集しない | `kubeadm-cluster.yml`がPod CIDRだけ置換して適用 |
| [README.md](README.md) | ファイルの関係・操作方法・制約・検証状況 | コードを読む入口 |

`.j2` はJinjaテンプレート。Ansibleが `{{ 変数名 }}` を環境別の値に置き換え、設定ファイルや標準入力を生成する。テンプレート自体に実際の参加トークンは含めない。

実行順は次のとおり。

```text
hosts.yml + group_vars（対象と設定値）
  └─ site.yml
       ├─ preflight.yml         変更前の照合
       ├─ os-setup.yml          OSの前提設定
       ├─ node-setup.yml        パッケージ・containerd
       └─ kubeadm-cluster.yml   初期化・Flannel・参加・状態確認
  └─ verify.yml                 構築後に別途実行する通信検証
```

`kubeadm-cluster.yml` はAnsible Playbook。旧名 `cluster.yml` はエディタでRancher RKEの設定スキーマに誤判定されたため、用途を明示する名前へ変更した。Playbook全体の実行は `site.yml` を入口にする。

## 何を変更するか

| 変更したい内容 | 編集する場所 |
|---|---|
| VMのCPU・メモリ・ディスク・DHCP予約 | 既存の `infra/libvirt/` 定義とVM構築手順 |
| 接続先IP・ホスト名・SSHユーザー・鍵のパス | 対象環境の `hosts.yml` |
| Pod/Service CIDR・パッケージバージョン・検証設定 | 対象環境の `group_vars/kubernetes_nodes.yml` |
| ファイルの書式・設定項目 | 対応する `templates/*.j2` |
| 構築の順序・条件・確認処理 | 対応する `playbooks/*.yml` |

### inventoryにIPを直接書く理由

`hosts.yml` は環境固有の値を宣言するファイルなので、`ansible_host: 192.168.122.10` のようにIPを直接記載してよい。**環境別inventoryには実値を置き、共通Playbookやテンプレートは `ansible_host` を参照する**という分担にしている。IPを別ファイルへ移すだけの変数は増やさない。

- 現在はlibvirtのDHCP予約でIPを固定しているため、固定IPのinventoryが構成に合う。`hosts.yml` を変えるだけでVMのIPが変更されるわけではない。実際の割り当てとDHCP予約も揃える。
- 別環境は `inventories/local/` をコピーして接続先・設定値を変更し、`-i` にその環境を指定する。共通Playbookを編集しない。
- DNSで安定した接続先を管理する場合、Ansibleの接続先にはDNS名も利用できる。ただし今回のコードは `ansible_host` をAPI待受IP・ノード内部IPにも使うため、**現在はIPv4アドレスを指定する**。DNS接続や複数NIC対応時には接続先と内部IPを分ける。
- 今回のプライベートIP・公開鍵・鍵のパスは、秘密鍵やトークンの実値とは区別する。秘密鍵・参加トークン・kubeconfigの内容はGitに入れない。

## コードの読み方・表記ルール

- 最初に `hosts.yml` と `group_vars` で対象と設定値を読み、`site.yml` の順に各Playbookを追う。
- 処理のまとまりごとに日本語コメントを付け、目的や停止条件を説明する。公式Flannel原本は検証値を保つため編集しない。
- タスク名・エラー等の実行時メッセージは英語、README・構築手順書・コメントは日本語とする。
- 長い引数列・条件式は複数行にし、機密値の出力抑制や初回のみ実行する条件を処理の近くに置く。

## OS設定

対象のPlaybookは `playbooks/os-setup.yml`。

### 管理する設定

| 対象 | 設定内容 |
|---|---|
| 現在のswap | 使用中の場合だけ `swapoff -a` で無効化 |
| `/etc/fstab` | 有効なswap登録だけをコメントアウト。変更時に元ファイルをバックアップ |
| `/etc/modules-load.d/k8s.conf` | `overlay`・`br_netfilter`・`vxlan` を起動時に読み込む |
| 現在のモジュール | 未読み込みのモジュールだけを `modprobe` で読み込む |
| `/etc/sysctl.d/99-kubernetes.conf` | ブリッジのIPv4・IPv6フィルタリングとIPv4転送を有効化 |
| 現在の通信設定 | ファイル変更または実際の値との差がある場合に設定を適用 |

2つの設定ファイルはAnsibleが全体を管理する。変更時には対象VM側へバックアップを保存する。今回のVMではswap登録はもともとなく、fstabは変更されない。fstab以外でswapを生成する仕組み（zramや独自のswap unitなど）は管理対象外。

### kubectlのエイリアス・Bash補完

`files/kubectl-shell.bash` の内容をinventoryのSSHユーザーの `~/.bashrc` に管理ブロックとして追加する。既存設定を保持し、変更前のバックアップとBash構文検査を行う。`bash-completion` も導入する。

- `k`：`kubectl`
- `kgn`：`kubectl get nodes -o wide`
- `kgpa`：`kubectl get pods -A -o wide`
- `kctx`：`kubectl config current-context`
- `kubectl`・`k`：BashのTab補完。kubectl導入前は補完処理をスキップし、導入後のシェルで有効になる。

OS設定全体に含まれるが、シェル設定だけを適用する場合は `--tags shell` を指定する。対象は両VMのSSHユーザーで、root用設定やkubeconfig・アクセス権限は追加しない。手元のホストには同じファイルの内容を別途反映する。

```bash
# リポジトリルートで変更予定を確認し、シェル設定だけを適用する。
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --tags shell --check --diff
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --tags shell --diff
```

新しいSSH接続か `source ~/.bashrc` で反映し、`alias k kgn kgpa kctx` と `complete -p kubectl k` で定義を確認する。2026-12-06にホスト・両VMの対話Bashで定義と `k ge` → `get` の補完候補を確認。両VMへの実適用後、再適用はともに `changed=0 failed=0`。これはシェル設定だけの検証で、OS設定全体・クラスタ再構築の実適用検証には含めない。

### 実行前提

- ホストにAnsibleが導入されていること。標準モジュールだけを利用し、追加コレクションは不要。構文・チェックモード検証にはansible-core 2.16.3を使用。
- 両VMが起動済みで、inventoryのユーザー・鍵でSSH接続できること。SSHのホスト鍵確認は有効のまま利用する。
- VM側でPython 3とパスワードなしsudoが利用できること。鍵の秘密値やパスワードはinventoryに書かない。

### 確認と適用

以下はリポジトリルートからホスト上で実行する。

```bash
# 接続先と実行対象を確認する（VMへの設定変更なし）
ansible-inventory -i infra/ansible/inventories/local/hosts.yml --graph
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --list-hosts

# 構文を確認する
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --syntax-check

# 両VMの現在値と設定ファイルを確認し、変更予定を表示する
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --check --diff
```

チェックモードでは設定の書き込み・swap無効化・モジュール読み込み・sysctl適用を行わない。状態取得のコマンドは実行する。未設定のVMでは、モジュールを実際に読み込まないためsysctl取得が失敗することがある。また、swap無効化とsysctl適用のタスクはスキップされるため、`changed=0` だけで完了とは判断しない。

変更予定を確認した後、次で適用する。1台ずつ進める場合は末尾に `--limit cp-1` または `--limit worker-1` を付ける。

```bash
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/os-setup.yml --diff
```

同じコマンドをもう一度実行し、両VMとも `changed=0`・`failed=0` になることを確認する。再起動は自動実行しない。再起動後の確認方法と期待値は [構築手順の3.1](../../docs/Tips/kubeadm-k8s-deploy.md#31-os設定両vmで実行) を参照する。

### 検証結果（2026-12-01）

- ansible-core 2.16.3で構文チェック成功。inventoryの対象が `cp-1`・`worker-1` の2台であることを確認。
- 両VMで `--check --diff` が成功し、それぞれ `ok=8 changed=0 unreachable=0 failed=0 skipped=2`。使用中のswapがなく、fstab・永続設定ファイル・読み込み済みモジュールが定義と一致した。現在のsysctl値も3項目すべて `1`。
- fstabの置換条件はダミー入力で確認し、swap行だけがコメントアウトされ、再実行で追加変更がないことを確認。
- 実適用と再適用による冪等性、未設定VMからの構築は未検証。VMのOS設定変更・再起動は実施していない。

## クラスタ全体の再構築

### 対象と前提

- Ubuntu 24.04 amd64、Control Plane 1台・Worker 1台以上。SSH・Python 3・パスワードなしsudoが利用でき、ホスト名がinventoryの名前と一致すること。
- VM作成は既存libvirt XML・cloud-initと構築手順書を再利用する。このPlaybookはSSH接続可能なVMからを担当し、別の仮想化基盤でも同じ前提を満たせば利用できる。
- Ansible実行ホストはLinuxで `ip` を利用できること。追加Ansibleコレクションは不要。ノードはUbuntu/KubernetesのAPTリポジトリとコンテナレジストリへHTTPS接続できること。
- 今回のNAT内のVM構成を対象とし、UFWが無効であることを検査する。有効な場合は停止し、自動無効化しない。別環境ではAPI（TCP 6443）・kubelet等のKubernetes用通信、VXLAN（ノード間UDP 8472）・DNS・イメージ取得等の経路を事前に設計する。UFW以外のファイアウォールは自動検査しない。
- ホストとVMのmain経路でPod/Service CIDRの重複を確認する。未接続VPN、ポリシールーティング、別ホストの全経路までは判定しないため、利用予定のネットワークも事前に確認する。

### 環境別設定

既存の `inventories/local/` をコピーし、その環境の `hosts.yml` と `group_vars/kubernetes_nodes.yml` を変更する。共通Playbookを複製しない。

- `control_plane`：1台のみ。`workers`：1台以上。ホスト名・管理IP・SSHユーザー・鍵のパスを設定する。
- Pod/Service CIDR、ノード単位のマスク、ユーザー用kubeconfigを置くユーザーを設定する。
- 指定IPはAPI・ノード内部通信に使う単一のIPv4アドレス。複数NIC・HA・ロードバランサーはこの実装の対象外。
- 機密値や参加トークンはinventoryに記載しない。SSH秘密鍵もリポジトリ外に置く。
- パッケージの固定値は今回の環境の実測値。取得元から指定バージョンが消えた場合は停止する。自動的に最新へ切り替えない。長期間の再現にはOSイメージ・APTパッケージ・コンテナイメージの保管を別途整備する。

### 確認と適用

すべてリポジトリルートから**ホスト上で**実行する。新規構築時は全ノードを対象とし、`--limit`でControl Planeを除外しない。

```bash
ansible-inventory -i infra/ansible/inventories/local/hosts.yml --graph
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --list-hosts
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --syntax-check
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/verify.yml --syntax-check

# 事前条件のみ。設定の書き込み・API変更は行わない。
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/preflight.yml --check

# 変更予定の確認。初期化・参加・APIへのapplyはスキップする。
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --check --diff
```

対象と差分を確認し、環境変更の承認を得た後に実適用する。

```bash
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/site.yml --diff
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/verify.yml
```

構築完了後、`site.yml` を再実行し、不要な変更・トークン発行・再初期化がないことを確認する。`verify.yml` は検証用Namespace `net-check-iac` にリソースを残す。失敗時も調査用に残し、成功後に片付ける場合は次を実行する。

```bash
ansible-playbook -i infra/ansible/inventories/local/hosts.yml infra/ansible/playbooks/verify.yml -e verification_cleanup=true
```

`verification_cleanup=true` は指定Namespace全体を削除する。そのNamespaceは検証専用にし、他用途で使わない。

### 実装の動作

- `site.yml`：事前条件→既存OS設定→固定パッケージ・containerd→初期化・Flannel→Worker参加→ノード・システムPod確認。
- `kubeadm init` はadmin.confがないときだけ実行。APIマニフェストだけがある等の途中状態は停止する。自動resetはしない。
- 既存クラスタのPod/Service CIDR・Kubernetesバージョン、導入済み主要パッケージのバージョンが定義と異なる場合は、変更前の事前確認で停止する。これはアップグレード用Playbookではない。
- 既存Workerのkubelet設定とクラスタ登録の不一致も停止する。Control PlaneのIPと登録済みノードの内部IP・バージョンを確認する。
- 新規Workerごとに有効期限10分の参加トークンを生成し、JoinConfigurationをstdinで渡す。Ansibleログ・diff・ファイルに実値を出さず、参加処理後は失敗時もトークン削除を試みる。通信断等で削除できなくても期限で失効する。トークンはAnsibleのメモリとクラスタのSecretで一時的に扱う。
- 初期化も `--skip-token-print` と `no_log` を使用する。kubeadm初期化時の既定トークンはクラスタ内に作成され、既定24時間で失効する。コードには保存しない。
- kubeconfigはCP上だけに作り、既存ユーザー設定を上書きしない。ホストへ認証情報を回収しない。Ansible factキャッシュを有効化せず、独自のデバッグ出力や `ANSIBLE_DEBUG` で秘密値を出さない。
- Flannelは手作業時と同じリリース添付ファイル（https://github.com/flannel-io/flannel/releases/download/v0.28.11/kube-flannel.yml）をGitで管理し、SHA-256を確認したうえでPod CIDRだけ置換する。実行時に最新版を取得しない。Gitタグ内のDocumentation版はselectorが異なるため混用しない。
- containerdはv3形式の最小設定を管理し、省略値は固定した実行バイナリの既定値に従う。既存設定の採用時にはファイル差分と再起動が生じるため、稼働中クラスタへの適用は作業時間を決めて行う。
- containerd・runc・kubernetes-cniもholdする。セキュリティ更新は計画的なバージョン更新として扱う。

### 完了条件と検証状況

実装確認と再構築の実証は区別する。

- 2026-12-06：`site.yml`・`verify.yml` の構文検証成功。全テンプレートをレンダリングしてYAML/TOMLを解析し、kubeadm自身の `config validate` でinit・ダミートークンのjoin設定を検証した。
- 両既存VMに対するpreflightは `changed=0 failed=0`。`site.yml --check --diff` は両VMで `changed=6 failed=0`。予告差分はVXLAN永続設定・ASCII公開鍵・APT参照先・追加3パッケージのhold・containerd設定。`changed`は変更予定の件数で、実際には書き込んでいない。
- 提案するcontainerd設定を `containerd config dump` で解析し、現在の実効設定と差がないことを確認した。ファイル表現は異なる。
- Flannelと検証リソースのserver dry-runに成功。Flannelは全リソースが `unchanged`。Gitタグ内の定義とリリース添付ファイルのselector差異を検出し、実環境と同じ添付ファイルへ揃えた。重複CIDRを与える検証では変更前に停止した。機密値の典型パターンの混入チェックも通過。
- 可読性整理・`kubeadm-cluster.yml`への改名後も構文検証に成功。実行時メッセージの英語統一を検査し、preflightは両VMで `changed=0 failed=0`。設定検証とFlannel・検証リソースのserver dry-runも再確認した。エディタ上でのスキーマ表示の解消は新しいファイルを開いて確認する。
- 未検証：新規VMへの実適用、初期化・参加の自動実行、実適用後の再実行による冪等性、`verify.yml` の実適用。チェックモードではこれらを実証できない。
- 再構築の完了条件：別VMへ適用し、両ノードReady・Flannel/CoreDNSのrollout成功、Pod IP・Service IP・DNS名でnginxのHTML取得、再実行時に不要な変更がないこと。その後、構築手順書へ結果を追記する。
