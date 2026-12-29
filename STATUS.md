# Recipe Platform｜開発状況

更新日：2026-12-29

## 作業再開

- 2026-12-27（GPU実習）：既存CP-1にWorker-2を追加し、3台Ready、RX 7800 XTのPod割当、vLLMの生成とGPU計測を確認。実習環境は保持中。参加前への復元は利用者の合図後に実施する。[検証・復元手順](docs/Tips/worker-2-gpu.md)

- 2026-12-14（T-071完了）：ユーザーが両VMの元qcow2を退避し、バックアップのコピーで起動。起動間隔が空き、単体Podが削除されたため、ユーザーがReplicaSetを適用した。CodexがACPIを有効化した `Worker-1` の正常停止と再起動を検証し、両ノードの `Ready`、ReplicaSetのPodの `1/1 Running`、ホストからWebのHTTP 200を確認した。[復元検証とACPI設定](docs/Tips/libvirt.md#復元コピーの起動とworker-1の正常停止を確認する)
- 2026-12-12（T-071）：ユーザーが停止中の `CP-1`・`Worker-1` のVMバックアップを取得。Codexが両VMのqcow2・永続定義XML・cloud-init ISOの計6ファイルを元と照合し、両qcow2の整合性検査に成功。バックアップはホストの `~/vm-backups/` 配下に保存。[バックアップ手順](docs/Tips/libvirt.md#停止中のcp-1とworker-1をバックアップする)

- 2026-12-07：最小Webアプリを単体Pod・Serviceでローカルクラスタへ配置。PR #8はマージ済み。両VMをゲスト内から再起動し、再起動前後のboot IDの変化と両ノードReadyを確認。Podはworker-1で `1/1 Running` に復帰し、ServiceのEndpointSliceは再起動後のPod IPを参照。ホストのport-forward経由でHTTP 200とトップページのタイトル・見出しを確認。LoadBalancerによる接続は後続課題（B-007）。MVPとPostgreSQLの確認を含むT-069は未完了。

- 作業場所は `~/projects/recipe-platform`。Webアプリは `apps/web/`。
- [PR #4](https://github.com/tatsu-otoshigo/recipe-platform/pull/4) は GitHub の `main` にマージ済み（`068b2ba`）。次回から再開ルールやGitのTipsは別PRにまとめる。

### 次のタスク

**次回は[レシピ一覧](docs/Tips/recipe-platform-development.md#一覧を表示する)の仮表示を、登録日・料理名・元ページへのリンクに置き換える（T-036の一部）。** 2026-12-29にCodexが `feat/t-036-read-recipes` でLint・本番ビルドの成功を確認。ローカルで起動したNext.jsの `/recipes` がHTTP 200を返し、仮表示した3件のID・料理名・URL・日本時間の登録日と順序が実DBのSQL結果に一致した。再開時は `apps/web` で `npm run dev` を実行し、`/recipes` を開く。ブラウザでの表示とリンクの確認、登録処理はこれから行う。

現在の開発DBには[初回マイグレーション](apps/web/src/app/db/migrations/001_create_recipes.sql)を適用済み。T-035は進行中で、既存テーブルの更新マイグレーションは未検証。

2026-12-29にユーザーがホストから `SELECT 1` を実行し、`1` が1行返ることを確認した。続いて `recipes` にダミーデータを3件登録し、同じ `recipe-db-data` でコンテナを作り直した。CodexがSQLファイルと実DBの4列・制約・既定値を照合し、作り直す前後のCSV全3行・4列の一致を確認した。新しい `recipe-db` は稼働中、元の `recipe-db-before` は停止中。両方が同じボリュームを使うため、起動するのは1台だけにする。[構築・比較手順](docs/Tips/recipe-platform-development.md#レシピテーブルを準備する)

| 順序 | 作業 | 完了条件 |
|---|---|---|
| 1 | ホストPCのDockerでPostgreSQLを起動する | 名前付きボリュームを付けて起動し、ホストから接続して `SELECT 1` が `1` を返す。 |
| 2 | `recipes` テーブルとダミーデータを用意する | テーブルの作成手順をコード化する。SQLでダミーデータを取得でき、同じボリュームでコンテナを作り直してもデータが残る。 |
| 3 | Next.jsのサーバー側でDBを読み取り、Reactで一覧を表示する | ホストのブラウザでダミーレシピの登録日・料理名・URLを表示し、元ページを開ける。ここを最初の実装の区切りとする。 |
| 4 | 登録、料理名検索、編集・削除を順に追加する | 設計書第10章の確認項目を、ホストPCのブラウザでダミーデータを使って満たす。 |
| 5 | T-069に向け、ローカルKubernetesでWebとDBを動かす | 別々のPodで起動し、ホストから基本操作ができる。DBのPodを作り直しても登録データが残る。 |

#### PostgreSQLの選定メモ（2026-12-08調査）

- **PostgreSQL 18.7、Docker公式イメージ `postgres:18.7-bookworm`** をローカルで使用中。18系は2030-11-14までサポートされ、18.7は調査時点の最新修正版。今回の基本操作に19系の新機能は必要なく、修正が積み重なった18系で始められる。タグを明示して起動に使った版を追えるようにし、更新時に同じ18系の最新修正版を確認する。[PostgreSQLのバージョン方針](https://www.postgresql.org/support/versioning/)・[Docker公式イメージ](https://hub.docker.com/_/postgres)
- PostgreSQL 18の公式イメージでは、名前付きボリュームを `/var/lib/postgresql` にマウントする。既定のデータディレクトリはその配下の `/var/lib/postgresql/18/docker`。[Docker公式イメージのPGDATA説明](https://hub.docker.com/_/postgres#pgdata)
- 最初はホストPCで動作を確認し、ConfigMapとSecretはKubernetesへ移す段階で検討する。ホスト名やポートなどの設定とパスワードを分け、データの保存はボリュームで扱う。本番DBの配置と採用バージョンはT-005で検討する。

### ローカルKubernetes構築の確認済み事項

T-066〜T-068は完了。両VMでOS設定とcontainerdの稼働・設定、kubeadm・kubelet・kubectl `v1.37.3`（パッケージ `1.37.3-1.1`）と3パッケージの更新固定を確認済み。両ノードのReady、システムPodのRunning、ノード間のPod・Service・DNS通信を確認済み。検証用の `net-check` Namespaceは削除確認済み。T-070は実装と事前検証までを完了とし、別VMでの再構築実証は後続検証とする。

①OS設定は [infra/ansible](infra/ansible/README.md) へAnsible化済み。構文チェックと両VMのチェックモードは成功（両VMとも `changed=0 failed=0`）。実適用・再適用と未設定VMからの構築は未検証。2026-12-05のユーザー希望により、当面は学習のため手作業で進める。containerdの手順は [構築手順の3.2](docs/Tips/kubeadm-k8s-deploy.md#32-containerd導入設定各vmで手作業) を参照する。

### T-070：kubeadm環境のIaC化（完了・2026-12-06）

- [PR #7](https://github.com/tatsu-otoshigo/recipe-platform/pull/7) をレビューし、ユーザー指示によりmainへマージ済み（`418db8a`）。Ansible/Bash構文、全変更ファイルの秘密値の典型パターン検査、Flannelチェックサム、両VMのpreflight・シェル設定チェックモード（`changed=0 failed=0`）に成功。PRのCIチェック実行結果はなし。別VMからの再構築検証は今回の範囲外。以下の「未コミット」は実装完了時点の記録であり、対象コードは本PRでコミット・マージ済み。

- 追加依頼：ホスト・cp-1・worker-1の `tkmt` に `k`・`kgn`・`kgpa`・`kctx` とkubectl/kのBash補完を反映。AnsibleのOS設定へ `shell` タグで追加し、構文検証・チェックモード・両VMへの実適用・再適用（両VMとも `changed=0 failed=0`）に成功。3環境の対話Bashで定義・補完候補を確認済み。変更したのはシェル設定のみで、クラスタ再構築の検証は引き続き未実施。

- ユーザー指示により、今回の完了条件を「IaC実装・構文検証・設定検証・既存VMでのチェックモード成功・手順記録」に変更し、確認済みの実績に基づいて完了とした。別VMでの再構築実証と再適用の冪等性確認は今回の完了条件から外し、必要時の後続検証とする。コードは未コミット。

- 追加レビューに基づき、Ansible READMEへ各ファイルの位置づけ・参照元・生成先・設定変更箇所を一覧化。処理ブロックごとの日本語コメントと英語の実行時メッセージへ整理した。
- エディタの `cluster.yml` に対するRKEスキーマ誤判定を避け、`kubeadm-cluster.yml` へ改名し呼び出し元も更新。IPは環境別inventoryに集約し、固定IPとDHCP予約の整合性・別環境への移植方法をREADMEへ記録した。
- 整理後の構文チェック、英語メッセージ検査、既存両VMのpreflight（`changed=0 failed=0`）、kubeadm・containerd設定検証、Flannel・検証リソースのserver dry-runに成功。実環境への設定変更は行っていない。

- ユーザー依頼により既存 `infra/ansible` を拡張。OS設定・inventory・libvirt資産を再利用し、固定パッケージ導入、containerd、kubeadm初期化、Flannel、Worker参加、Ready確認を追加。別PlaybookでPod・Service・DNS通信を検証する。バックアップ・レストアは対象外。
- 参加トークンは実行時のみ有効期限10分で生成し、stdinで渡して処理後に削除を試みる。初期化・トークン・join・kubeconfigのタスクは出力を抑制し、機密値をGitに保存しない。
- OS・主要パッケージ・コンポーネントイメージの実測バージョン、実行場所とコマンドを [構築手順書](docs/Tips/kubeadm-k8s-deploy.md#ansibleによる再構築) に記録。
- 構文検証、テンプレートのレンダリング・YAML/TOML解析、kubeadm自身によるinit/join設定検証、containerd設定の実効値比較に成功。既存VMでのチェックモードは成功（設定変更なし、差分予告あり）。
- Flannel・検証リソースのserver dry-runも成功。Flannelは手作業時と同じ公式リリース添付ファイルに揃え、既存クラスタとの `unchanged` を確認。重複CIDR時の停止・機密値の典型パターン検査にも成功。WBSへT-070を進行中として追加し、再構築実証を残件として記録した。
- 未検証：新規VMへの実適用、自動初期化・Worker参加、通信検証Playbookの実適用、再実行による冪等性。実環境への適用・VM作成・削除・再起動は行っていない。IaCからの再構築実証は未完了。

### T-068：CNI導入・疎通確認（完了・2026-12-06）

- ユーザーによる検証後、Codexが読み取りの状態確認とHTTP・DNSリクエストで再確認。cp-1のnet-server `10.244.0.4`、worker-1のnet-client `10.244.1.2` はともに `1/1 Running`・再起動0回。
- クライアントからPod IP・Service IP `10.96.2.205`・DNS名 `net-server.net-check.svc.cluster.local` の3経路でnginxのHTML取得に成功。DNS名は上記ClusterIPへ解決され、EndpointSliceはサーバーPodを指している。
- 両ノードReady、worker-1の役割表示 `worker` を確認。T-068の完了条件を満たしたため完了とした。コマンド・説明・結果を [構築手順の5.1](docs/Tips/kubeadm-k8s-deploy.md#51-pod間通信servicednsを検証する) に追記。
- 検証対象はworker-1からcp-1への接続。逆方向の新規接続・外部公開・負荷・障害時動作は未検証。検証用Namespace `net-check` の削除はユーザーの次の作業で、未実施・未確認。

### T-067：Worker参加レビュー（完了・2026-12-06）

- ユーザーによるWorker参加後、Codexが読み取り確認。cp-1・worker-1とも `Ready`、Kubernetes `v1.37.3`、内部IPはそれぞれ `192.168.122.10`・`192.168.122.11`。
- Pod CIDRはcp-1が `10.244.0.0/24`、worker-1が `10.244.1.0/24`。Flannel DaemonSetは希望2・Ready2、両ノードのFlannel・kube-proxyとその他システムPodはすべてReady・Running、再起動0回。
- 初期化・Worker参加の完了条件を満たしたためT-067を完了とした。次はアプリPodの起動とノード間Pod通信・DNS・Service経由通信の検証。これらは未検証であり、Readyのみで通信成功とは判定していない。
- Codexは参加コマンドを代行せず、トークン・秘密鍵の取得や表示も行っていない。

### T-067：cp-1初期化・Flannel導入レビュー（2026-12-06）

- ユーザーの作業完了報告後、Codexがcp-1をSSHで読み取り確認。cp-1は `Ready`、Control Plane・kube-proxy・CoreDNS・FlannelのPodはすべて `Running`、各コンテナはReadyで再起動回数0。
- kubeadm設定のPod CIDR `10.244.0.0/20`・Service CIDR `10.96.0.0/22`、cp-1のPod CIDR `10.244.0.0/24` を確認。Flannel設定も `10.244.0.0/20`・VXLANで一致し、イメージは `v0.28.11`、DaemonSetは希望1・Ready1。
- 現在登録されているノードはcp-1のみ。次はWorker参加。ノード間Pod通信・DNS問い合わせ・Service経由通信は未検証。T-067は進行中。
- 初回のserver dry-runは、Namespaceが保存されず後続リソースの検証がNotFoundになった。Namespaceを先に作成してから検証・適用する手順を案内した。Codexはクラスタを変更していない。

### T-067：ネットワーク設計（2026-12-06）

- ユーザー決定により、Pod CIDRは `10.244.0.0/20`、Service CIDRは `10.96.0.0/22` を採用。[構築手順のネットワーク方針](docs/Tips/kubeadm-k8s-deploy.md#kubernetes用のネットワーク) に範囲・選定理由・ノード単位の割り当ての前提を記録した。
- ホスト・両VMの現在のIPv4経路と照合し、確認済みの自宅LAN・VM用・Docker用およびPod用とService用の相互重複がないことを確認。未接続のVPN等の範囲は未確認。
- ユーザーの構築完了優先の方針に基づき、CNIはFlannel（VXLAN方式、kube-proxy併用）を採用。導入バージョンと対応条件・VMの前提確認は次の作業。クラスタへの設定・初期化は未実施。

### T-066：ノード前提準備（完了・2026-12-06）

- 両VMの保存済みBash履歴を基に、Kubernetesツールの導入・更新固定・確認手順を [構築手順の3.3](docs/Tips/kubeadm-k8s-deploy.md#33-kubernetesツール導入更新固定各vmで手作業) に記録。入力ミス・重複を除き、共通手順に整理した。
- ユーザーの追加作業完了報告を受け、CodexがWorker-1をSSHで読み取り検証。kubeadm・kubelet・kubectlはすべて `v1.37.3`、パッケージは `1.37.3-1.1`、3パッケージとも `apt-mark hold` 済み。先に確認済みのCP-1と同じバージョンに揃った。
- Worker-1はcontainerdの `active`・`enabled`、CRI関連プラグイン `ok`、設定ダンプの `SystemdCgroup = true` を維持。swapなし、`overlay`・`br_netfilter` 読み込み、sysctlの3項目が1であることも再確認した。
- 両VMでOS設定・containerd・Kubernetesツールの導入結果を確認でき、構成を本書と手順書に記録したため、T-066を完了に更新。以下の途中経過に記載されたWorker-1未導入・未確認の残件は解消した。
- クラスタ初期化・CNI導入・Worker参加・Pod起動は後続作業。kubeletによるPod実行やCRI API呼び出しは未検証。CodexはVM設定やサービスを変更していない。

### T-066：Worker-1起動後の再確認（2026-12-06）

- ユーザーによるWorker-1起動後、CodexがSSHで読み取り検証。公式v1.37 aptリポジトリは登録済みで、kubeadm・kubelet・kubectlの導入候補は `1.37.3-1.1`。ただし `dpkg-query` では3パッケージとも該当なし、`apt-cache policy` のInstalledも `(none)`、各コマンドも見つからず、現時点で未導入と確認した。
- containerdの `active`・`enabled`、CRI関連プラグイン `ok`、設定ダンプの `SystemdCgroup = true` を維持。swapなし、必要モジュール読み込み、sysctlの3項目が1であることも確認。
- 次はWorker-1で3パッケージをCP-1と同じバージョンで導入・更新固定し、結果を確認する。T-066は進行中を継続。CodexはVMの状態・設定を変更していない。

### T-066：Kubernetesツール導入レビュー（2026-12-06）

- ユーザーの完了報告を受け、CodexがCP-1を読み取り検証。kubeadm・kubelet・kubectlはすべて `v1.37.3`、aptパッケージは `1.37.3-1.1`。公式のv1.37 aptリポジトリと、3パッケージの `apt-mark hold` を確認した。
- CP-1はcontainerdの `active`・`enabled`、CRI関連プラグイン `ok`、設定ダンプの `SystemdCgroup = true` を維持。swapなし、`overlay`・`br_netfilter` の読み込み、sysctlの3項目が1であることも確認。
- kubeletは `enabled`・`inactive (dead)`。クラスタ初期化前で、今回のツール導入の完了条件に起動成功は含めていない。
- Worker-1は `virsh` で `shut off`、`192.168.122.11` へのSSHは到達不可。今回のツール導入結果は未確認で、未実施とは断定しない。ユーザーによるVM起動後の確認が必要なため、T-066は進行中を継続。
- CodexはVM起動・設定変更・サービス操作・クラスタ初期化を行っていない。

### T-066：CP-1のcontainerd設定（2026-12-06確認）

- ユーザーの導入完了報告を受け、CodexがCP-1（`192.168.122.10`）を読み取り検証。containerdパッケージは `2.2.1-0ubuntu1~24.04.4`、サービスは `active`・`enabled`、`ExecMainStatus=0`、Client / Serverはともに `2.2.1`。
- CRIの `images`・`runtime`・`grpc.v1 cri` はすべて `ok`。設定ダンプは `version = 3`、`disabled_plugins = []`、`SystemdCgroup = true`。
- 設定ファイルは13:28 JST更新、その後13:29 JSTにVMが起動。journalで前回・今回のboot IDの相違を確認し、予約IPへSSH接続できた。再起動前のboot IDをユーザーが比較記録したかは未確認。
- VM内の保存済みBash履歴に、接続先確認・containerd導入・既定設定生成・SystemdCgroup設定操作・サービス再起動・自動起動設定・VM再起動のコマンドがあることを抽出確認。履歴だけで成功とは判定せず、現在の状態と照合した。
- 起動ログにCNI設定なしのエラーあり。CRI API呼び出し・コンテナやPodの起動は未検証。両VMのcontainerd作業は確認済みだが、Kubernetesツール導入が残っているためT-066全体は進行中。CodexはVMの設定変更・サービス再起動・VM再起動を行っていない。

### T-066：Worker-1のcontainerd設定（2026-12-05確認）

- ユーザーのVM内Bash履歴とapt履歴から、Ubuntuのcontainerd導入、既定設定生成、`SystemdCgroup = true`、サービス再起動・自動起動有効化、VM再起動の流れを確認し、手作業の手順へ整理した。
- Codexが読み取り検証し、設定更新後のVM再起動、予約IPへのSSH接続、containerdの `active`・`enabled`、Client / Server `2.2.1`、CRI関連プラグイン `ok`、設定ダンプの `SystemdCgroup = true` を確認した。VMの設定変更は行っていない。
- CNI設定は未導入で起動ログにエラーあり。CRI API呼び出し・コンテナやPodの起動は未検証。CP-1のcontainerdとKubernetesツール導入の確認は残件。

| 段階 | 作業の目的 | 何をするか | 今の状態 | 完了条件 |
|---|---|---|---|---|
| T-013 Docker化の準備 | Webアプリのコンテナ化に必要なファイルの役割を理解する | PR #4のDockerfile・除外設定・READMEを確認する | 完了。PR #4 でマージ済み。2026-11-29 にユーザーの説明で3ファイルの用途を確認 | Dockerfile・.gitignore・READMEがコミットされ、それぞれの用途を説明できる |
| T-015 ローカルDockerで起動確認 | 手元でREADMEの手順を再現できることを確かめる | ビルド・起動し、ローカルからトップページにアクセスする | 完了。ビルド・起動コマンドの履歴と、同じイメージIDの `recipe-web:v1.2.0` が HTTP 200 を返すことを確認済み | `docker build` と `docker run` が成功し、`http://localhost:3000` でトップページが表示される |
| **T-014 PR・CIチェック設定** | PRごとに確認を自動で実行できるようにする | 更新した `main` を起点に、GitHub ActionsでPR時に実行するCIチェックを設定する | 完了。[PR #5](https://github.com/tatsu-otoshigo/recipe-platform/pull/5) で [Web CI](https://github.com/tatsu-otoshigo/recipe-platform/actions/runs/46219744713) が起動し、依存関係のインストール・Lint・Build が成功。PR は `main` にマージ済み（`ee574c7`） | PRを作成し、定義したCIチェックがGitHub上で実行される |

全タスクと最新の進捗は [WBS](https://docs.google.com/spreadsheets/d/1kV2muDEzD8aQBC8XFpUk5PAskgaYr4bqnVAvRnkglN8/edit) を参照。

## 1. 現在のフェーズ

要件定義・基本設計の詳細化と開発環境整備を進めている段階。T-012のNext.js / TypeScript最小アプリ作成を完了した。

### これまでに決定したこと

- Next.js（App Router） / React / TypeScript / PostgreSQLを採用
- Google Cloud上のGKEを実行基盤として採用
- TerraformとGitHub Actionsを利用
- モノレポ構成とし、アプリケーションは`apps/web/`に配置
- Docs as Codeを採用
- 当面はユーザーがアプリケーションを実装し、Codexがコード例・構成・手順の説明とレビューを担当する
- インフラ・DBの設計・構築・運用はユーザー主体

詳細は既存の要件定義書・基本設計書を参照する。

## 2. 現在の作業状況

GitHubリポジトリ `tatsu-otoshigo/recipe-platform` を作成し、初回push済み。要件定義書・概要設計書を `docs/` に配置済み。

### T-012：最小アプリ作成（完了）

- `apps/web/` にNext.js 16.4.6 / React 19.3.0 / TypeScriptのアプリを生成。
- トップページを変更し、ページタイトル・説明・日本語設定を反映。
- 開発サーバー起動とブラウザ表示を確認。
- ユーザー実行の `npm run lint` と `npm run build` が成功。ビルド時の型チェックも成功。
- `.next/` と `node_modules/` がGitの追跡対象外であることをCodexが確認。
- ユーザーがGitHub上で `main` へのマージと作業ブランチ削除を完了したと報告。

### T-011：GitHubリポジトリ作成（完了）

- リポジトリ作成と初回pushを確認済み。2026-11-29にユーザーから `git clone` の成功報告を受け、WBSを完了に更新。

### ローカルKubernetes環境：VM起動・初期設定確認

- 2026-11-29のユーザー操作ログをレビューし、Ubuntu Noble cloud imageのSHA-256照合が `OK` であることを確認。
- `CP-1.qcow2`・`Worker-1.qcow2` の仮想容量がともに30GiB、所有者・グループが `libvirt-qemu:kvm`、権限が `0640` であることを確認。
- 再構築コマンドを [kubeadm構築手順](docs/Tips/kubeadm-k8s-deploy.md#24-vmディスクとcloud-init設定ディスクを準備する) に反映。
- 設定ISO2枚について、XMLの参照先への配置、ISO9660形式・`cidata`ラベル、最新user-dataとVMごとのmeta-dataとの内容一致を確認済み。公開鍵の形式・`~/.ssh/id_ed25519.pub`との一致・cloud-initスキーマ、配置済みISOの `0640 libvirt-qemu:kvm` も確認済み。
- 2026-11-30、ユーザーからVM起動完了の報告を受け、Codexがホスト上で両VMの `running` を確認。永続定義はそれぞれ2 vCPU・4 GiBで、ディスク・ISOの参照先もGit管理のXMLと一致。
- DHCPリースはCP-1が `192.168.122.10/24`、Worker-1が `192.168.122.11/24`。MACアドレスに対応する予約が稼働中・永続設定の両方に存在することを確認。
- ユーザー提示の操作履歴から、ネットワークXMLの差分確認・再定義・VM起動前のネットワーク再起動、VM XMLの検証付き登録、両VMの起動・NIC・IP確認をレビュー。入力ミスと不要な繰り返しを除き、構築手順書の2.5へ反映。ネットワークを再起動せず予約だけを反映する方法も併記。
- ユーザー提示のSSH操作ログで、両VMへユーザー `tkmt` と指定したEd25519鍵で接続できること、cloud-initが `status: done`、`sudo -n whoami` がパスワード要求なしで `root` を返すことを確認。ゲストOSはUbuntu 24.04.5 LTS。両VMのログイン時表示では `/` が28.02GBで、元の3.5GiBイメージからの領域拡張も確認できる。
- ユーザー提示ログで `virsh reboot` の受付と、その後の同一IPへのSSH接続を確認。ただしCodexが両VMの起動履歴を調べたところ、現在の起動は2026-11-29 15:04 UTCから継続し、journal・wtmpとも最初の起動1回だけだった。再起動が成立したことは確認できず、再起動前後のboot IDを比較して再確認する必要がある。
- Codexが両VMへSSH接続し、cloud-initの `done`、パスワードなしsudo、`df -h /` の29Gを確認。相互pingは両方向とも3回中3回成功・損失0%。両VMでGoogleのIPv4名前解決と、HTTPSのリダイレクト追従後のHTTP 200も確認した。
- 両VMの稼働中XMLにACPIを含む `features` 定義がなく、CP-1のカーネルログも `ACPI: Interpreter disabled.`。ホストからの再起動が成立しない原因としてACPI無効を疑う。レビューではXML・VM環境を変更していない。VM作成段階全体と、Kubernetesのノード前提準備（T-066）はまだ完了扱いにしない。
- 保存先ディレクトリは引き続き `0711 libvirt-qemu:kvm`。プールXMLの `0711 root:root` と相違しているが、VM起動は確認済み。所有者を戻すコマンドは構築手順書に記載済み。

### 残っている確認事項

- 2026-12-01：ユーザー操作による両VMの①OS設定完了をCodexが確認。両VM内の保存済みBash履歴と、SSHでの読み取り検証を照合した。設定ファイルの更新後に両VMが再起動し、予約IPへ接続でき、swap 0B・モジュール読み込み・sysctlの3項目が1であることを確認。起動時の設定読み込みサービスも成功。上記の再起動成立に関する未確認事項は解消した。ただしホストからのACPI再起動とXML修正は未確認で、今回確認できた操作はゲスト内からの再起動。
- 共通コマンドと検証結果を [OS設定手順](docs/Tips/kubeadm-k8s-deploy.md#31-os設定両vmで実行) に追記。ユーザーの履歴保存後、22:31 JST更新のホスト履歴で両VMの起動・SSH接続とCP-1への再起動要求も確認し、2.5へ補足した。操作時間帯の21:45〜22:15はユーザー申告で、個々のコマンドの時刻・結果は履歴から確定できない。
- 非公開リポジトリのrulesetは現行プランでは強制適用されない旨をGitHub画面で確認。PR経由の運用を継続する。

ローカルの作業ディレクトリ：

`~/projects/recipe-platform`

## 3. 開発上の注意点

- WBSを進捗管理の正本とする。
- 実装前に設計書を確認する。
- インフラ・DBの変更はユーザーが主体となる。
- ユーザーはアプリケーションの実装内容をレビューし、理解する。
- 完成を優先し、過剰な設計・最適化は避ける。
