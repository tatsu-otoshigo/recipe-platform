# Recipe Platform 概要設計（GCP構成・更新版）

更新日：2026-12-16

状態：**構成方針を反映した設計案（未実装）**  
対象：GCP構成・公開方式・日次運用およびGit戦略。設計方針の決定事項と実装時の未決定事項を区別する。

> 本書はユーザーの決定事項と、未決定の実装方式を区別する。構成図は論理構成であり、確定したネットワーク経路やTerraform構成ではない。

## 1\. システム概要と基本方針

夫婦で共有するレシピ管理Webアプリ。iPhoneのブラウザからGoogleログインし、レシピ登録・検索・編集・削除、および元URLを参照する。初回リリースでは食材名検索を重視し、在庫管理・SNS共有登録・献立自動生成は後続とする。

| 項目 | 方針 | 状態 |
| :---- | :---- | :---- |
| アプリ | Next.js（App Router） / React / TypeScript | 決定済み |
| DB | PostgreSQL | 製品は決定済み。配置は未決定 |
| GKE | **GKE Standard、ゾーンクラスタ1つ、Spot Worker 1台** | 決定済みの方向性。具体的なゾーン/VM仕様は未決定 |
| 稼働時間 | **日中のみ：夜間はノード0台、LBは削除** | 決定済み。具体的な時刻・自動化は未決定 |
| 公開 | **GKE Ingress (`gce`) → 外部Application Load Balancer** | 採用決定。HTTPS構成詳細は未決定 |
| DNS | Cloud DNS / 独自ドメイン | 採用方針。取得するドメインは未決定 |
| コンテナ | Artifact Registry | 採用決定 |
| オブジェクト保存 | Cloud Storage | 採用決定。バックアップ用途等は方式検討中 |
| 監視 | Cloud Monitoring / Cloud Logging | 本番の設計案 |
| CI/CD・IaC | GitHub Actions / Terraform | 利用方針決定 |
| 開発環境 | 物理PCの別SSDに導入したUbuntu 24.04 LTS上で開発。kubeadmを使用し、OS・ミドルウェア構成はAnsibleで管理 | ローカル検証用にControl PlaneとWorkerを各1台構築済み |
| 運用予算 | 目標1,000円/月、許容上限3,000円/月 | 合意済み。総額未検証 |
| 可用性・復旧 | 計画停止を許容、RTO 24h / RPO 24h | 合意済み。ただし計画停止と障害を区別して検証 |

Webは `apps/web` を1つのコンテナイメージとして配備する。Reactで一覧と入力フォームを作り、Next.jsのサーバー側で検索条件の処理、入力検証、PostgreSQLへのアクセスを行う。画面とサーバー側のコードにはTypeScriptを使う。[アプリケーション設計](application-design.md) に画面からDBまでの処理を示す。

「1リージョン・1ノード」は**ゾーンクラスタ1つを1リージョン内の1ゾーンに作る**という設計として扱う。リージョンクラスタ（複数ゾーンのControl Plane）ではない。

## 2\. 利用者視点の構成図

![利用者視点（GCPマネージドサービス反映）](../images/recipe_user_view.png)

- 利用者はCloud DNSで名前解決したIPへHTTPS接続し、GKE Ingressが管理する外部Application LBを経由してNext.jsにアクセスする。  
- 認証はGoogleアカウント。Googleログインに成功しても、夫婦の許可リストに一致しない利用者にはアプリのデータアクセスを認可しない。  
- PostgreSQLはインターネットへ直接公開しない。GKE内/外のどちらに置くかは後で決める。  
- **夜間はアプリを公開しない。** DNSが正常に応答しても、Ingress由来のLBが削除されているためHTTPS接続は失敗する。

## 3\. 開発・運用視点の構成図

![開発・運用視点（マネージドサービス反映）](../images/recipe_developer_view.png)

- Ubuntu 24.04 LTS（物理PCに直接インストール）上でkubeadmによるローカルKubernetesを検証する。AnsibleでOS・ミドルウェア設定を管理し、GitHubでソース・設計書・Terraform・Ansible・マニフェストを管理する。  
- GitHub Actionsが検証・コンテナイメージ作成を担い、Artifact Registryへpushする。GKEのWorkerがイメージをpullする。  
- CI/CDからGCPへの認証はWorkload Identity Federationを候補とする。権限とデプロイ方法は未決定。  
- 本番でCloud Logging / Cloud Monitoringを使う案とし、ローカルでは `kubectl logs` を基本に必要に応じPrometheus/Grafanaを追加する。クラスタ停止中も監視定義や保存済みログは残るが、Podの新規ログは出ない。  
- Cloud StorageはDBバックアップの保管先候補。バックアップの実行主体とデータ永続化方式は未決定。

## 4\. 日次起動停止の設計

**重要：GKE Ingressで作成されるLBにはVMのような停止操作がない。夜間のコスト削減はIngressを削除し、GKEが作成した関連LBリソースの削除完了を確認して実現する。** ノードを0台にするだけではLBは残り課金される。

| フェーズ | 操作案 | 要確認・判定条件 |
| :---- | :---- | :---- |
| 日中の開始 | Spotノードプール0→1、Pod Ready待ち、Ingress作成 | ノード・Pod・LBヘルスチェック・TLSの順に確認 |
| 日中の提供 | HTTPSで夫婦が利用 | HTTPで個人データを提供しない、アプリ認可確認 |
| 終了前 | 書き込み停止、DBバックアップ、バックアップ成功確認 | RPO 24h・データ整合性を優先 |
| 夜間終了 | Ingressを削除しLB関連リソースの削除完了を確認。その後ノード1→0 | LB削除は非同期。課金停止を確認する |
| 夜間 | Cloud DNS・Artifact Registry・Cloud Storage等は維持 | LBは存在せずURLは接続不能 |

起動停止の自動化にはCloud Scheduler等が候補。ただしScheduler単独で複数のAPI/Kubernetes操作を安全に順序制御するわけではない。Cloud Run Jobs、Workflows、GitHub Actions等との組み合わせ・最小権限を別途選定する。**現時点では自動化方式を確定していない。**

### 4.1 DNS、静的IP、TLSの課題

- 外部公開用ドメインのAレコードは、LBのフロントエンドIPを参照する。  
- **推奨検討案：グローバル静的IPを予約し、Ingressの再作成時に再利用する。** IPを毎日変えるとDNS更新や伝播遅延が発生する。  
- ただし静的IPはIngress削除では消えず、LBが存在しない夜間は**未使用の予約IP料金が発生する**。費用試算に必ず加算する。  
- Google管理証明書はDNS/IPとの整合やプロビジョニング完了を要する。毎朝のIngress再作成でHTTPS復帰が遅くならないかは**検証必須**。現段階で「数分で必ず復帰」と保証しない。  
- GKE Ingress (`gce`) に対するTLS方式の候補は `ManagedCertificate` または事前共有のCompute Engine SSL証明書。**Certificate Managerの証明書をそのままGKE Ingressへアタッチする構成は採用しない**（利用するならGateway API等との方式比較が必要）。  
- HTTPSのみを求める要件と、Google管理証明書の初回プロビジョニングの手順については公式制約を踏まえて具体化する。

## 5\. データ永続化・バックアップ

PostgreSQLの配置は未決定。**Spotノードが停止してもDBデータを失わない**ことが必須。GKE内へ配置する場合はPersistent Disk/PVCなど、ノードのライフサイクルから独立したデータ保存先を設ける。PostgreSQLをGKE外に置く案も比較対象とする。

Cloud Storageへバックアップを保存する構成を候補とする。日次バックアップの実行・成否検知・復元試験、停止時のトランザクション処理、保持期間はT-005で決定する。ディスクの永続化だけでRPO 24時間を満たしたと判断しない。

## 6\. 費用の見積対象

| 対象 | 稼働時間・課金上の着眼点 |
| :---- | :---- |
| GKE管理料金 | ゾーンStandardの無料枠クレジットの適用条件を確認。ノード停止中もクラスタ管理料金自体は発生 |
| Spot VM / 起動ディスク | ノード稼働時間、マシンタイプ、ディスクのライフサイクル |
| 外部Application LB | Ingress生成から削除完了までの転送ルール料金＋転送処理量 |
| 予約グローバルIP | 夜間にLBから外れると未使用IPの時間課金の可能性 |
| Cloud DNS | 管理ゾーン月額、クエリ量。独自ドメイン登録費は別 |
| Artifact Registry | 保存容量、転送量 |
| Cloud Storage | バックアップ容量、リクエスト、転送 |
| Cloud Logging / Monitoring | ログの取り込み・保存量、メトリクスや通知等の条件 |
| 自動化サービス | Scheduler / Workflows / Cloud Run Jobs等を採用した場合の実行料金 |

外部通信、Cloud NATを採用する場合の料金、DB永続ディスク、税・為替も費用試算に含める。**月額3,000円以内の達成は未検証**であり、LBの日次再作成による課金削減と運用負荷を実地検証する。

## 7\. 引き続き未決定の設計事項

1. Spotノードのマシンタイプ・ゾーン・稼働時間帯・ノード0へのスケール方式。  
2. PostgreSQLの配置とPVC・バックアップ・復元・停止時の扱い。  
3. 日次のIngress削除/再作成と静的IP・TLS証明書の再利用、HTTPS利用開始時間の実測。  
4. インフラ操作の自動化実行元・IAM権限・エラー時の再試行と通知。  
5. 監視・ログ・バックアップの具体的アラート条件と保存期間。  
6. コスト実測およびRTO/RPO・性能要件の検証。  
7. PostgreSQLの接続ライブラリとマイグレーション管理方法。独立したAPIの要否は [B-010](../backlog.md) で扱う。

## 8\. Git戦略

### 8.1 方針・ブランチ運用（T-008）

**GitHub Flow（`main` \+ 短命な`feature/*`ブランチ）を採用する。`dev`ブランチは作成しない。** 開発環境と本番環境の差はGitブランチの長期分岐ではなく、KubernetesのKustomize overlayやTerraformの環境固有設定で管理する。

- `main`：PRによる検証・レビューを経た統合済みのソース、構成定義、設計書を保持する。  
- `feature/T-xxx-内容`：WBSタスク等の小さな作業単位で`main`から作成する。PRマージ後は削除する。  
- 初回リポジトリ初期化のみ`main`への直接コミットを許容する。以降は原則PR経由とする。  
- ローカルUbuntu上のkubeadmクラスタで開発・検証し、GKE本番へは`main`に統合した変更をデプロイ対象とする。本番デプロイの自動実行・手動承認条件はCI/CD設計時に決定する。

### 8.2 Pull Request・コミット規則（T-009）

- PRには変更概要と検証方法・検証結果を記載する。  
- マージ前に利用可能なCIチェックの成功と変更差分の確認を行う。ブランチ保護や必須チェックの強制設定はCI構築時に段階的に導入する。  
- **Squash merge**を基本とし、`main`の履歴をタスク単位で追跡できるようにする。  
- コミットメッセージは**Conventional Commits**を基本とする。例：`feat: add recipe search`、`fix: handle missing recipe`、`docs: update overview design`、`ci: add lint workflow`。  
- Terraform・Ansibleなどのインフラ変更には慣例にない独自型`infra:`を使用してもよいが、型の選択肢を増やしすぎない。

### 8.3 Git管理対象・リポジトリ構造（T-010）

**Everything as Codeを基本方針とし、Gitリポジトリをシステムの宣言的な構成・設定・設計書のSingle Source of Truthとする。**

ただし、秘密情報、ユーザーデータ、バックアップ、Terraform Stateなどの実行時データはGit管理対象外とする。

将来的な複数アプリケーションへの拡張、およびHelm・GitOpsの導入を考慮し、責務ごとにディレクトリを分離する。

### **ディレクトリ構成**

```
recipe-platform/
│
├── .github/
│   ├── workflows/
│   │   ├── ci-app.yml             # アプリケーションCI
│   │   ├── ci-infra.yml           # Terraform等のCI
│   │   └── cd.yml                 # デプロイ
│   └── pull_request_template.md
│
├── apps/
│   └── web/                       # Next.jsアプリ
│       ├── src/
│       ├── public/
│       ├── Dockerfile
│       ├── .dockerignore
│       └── package.json
│
├── database/
│   ├── migrations/                # DBスキーマ変更履歴
│   └── README.md                  # Migration・復旧手順
│
├── platform/                       # Kubernetes実行基盤
│   └── kubernetes/
│       ├── base/                  # 共通マニフェスト
│       └── overlays/
│           ├── local/            # ローカルkubeadm
│           └── prod/             # 本番GKE
│
├── infra/                          # インフラ構築・構成管理
│   ├── terraform/
│   │   └── environments/
│   │       └── prod/             # GCPリソース
│   │
│   └── ansible/
│       ├── inventory/
│       ├── playbooks/
│       └── roles/
│
├── docs/
│   ├── requirements.md
│   ├── overview_design.md
│   ├── images/
│   ├── diagrams/
│   ├── adr/
│   └── runbooks/
│
├── .gitignore
└── README.md
```

※ Helm・GitOps導入時には`platform/helm/`、`platform/gitops/`を追加する。現段階では作成しない。

※ Terraformの共通モジュール化が必要になった場合は`infra/terraform/modules/`を追加する。

&nbsp;

### 8.4 `.gitignore`・機密情報の取り扱い

- リポジトリ直下に\*\*`.gitignore`を必ず配置\*\*する。  
- 除外対象：`.env` / `.env.*`（サンプルファイルは例外）、`node_modules/`、`.next/`、`.terraform/`、`*.tfstate*`、`*.tfplan`、秘密値を含む`*.tfvars`、ログ、ローカルキャッシュ、DBバックアップ・ダンプ等。  
- **追跡する対象：** `.env.example`（秘密値なし）、`package-lock.json`、`.terraform.lock.hcl`、Terraform / Ansible / Kustomizeの定義、DBマイグレーション、ドキュメント。  
- 秘密値、認証情報、Terraform State、レシピ等の実データ、バックアップ本体はGitに格納しない。Ansible Vaultを用いる場合も復号鍵やパスワードはGitに含めない。  
- `.gitignore`は新たな追跡を抑止する設定であり、**既にGitへコミットした秘密値は消せない**。初回の`git add`前に差分・対象ファイルを確認する。

### 8.5 図・設計書の管理

現在の概要構成図は次の相対パスで参照する。図の編集元もGitで保管し、図を変更したらMarkdownと画像を同じPRで更新する。

```
docs/
  overview_design.md
  images/
    user_view.png
    developer_view.png
  diagrams/
    user_view.dot
    developer_view.dot
```

この改訂版に同梱した図の編集元は**Graphviz DOT**形式。既存のdraw.io原本は上書きしていない。Gitに登録する際、DOT形式を採用するかdraw.ioへ統一するかは未決定とする。

### 8.6 CI/CD

モノレポ構成における不要なCI/CD実行を防ぐため、変更されたディレクトリに応じてワークフローを実行する。

GitHub Actionsの`paths`等を利用して対象を判定する。

| 変更対象 | 実行する処理 |
| :---- | :---- |
| `apps/` | Lint、型検査、テスト、Dockerビルド |
| `database/` | Migrationの検証 |
| `infra/terraform/` | terraform fmt・validate・plan |
| `infra/ansible/` | Ansible構文検証・Lint |
| `platform/` | Kubernetesマニフェスト検証 |
| `docs/` | 必要に応じてMarkdown・リンク検証 |

&nbsp;

PRでは変更内容を検証し、mainへのマージ後に必要なデプロイ処理を実行する。

TerraformはPRでplanの結果を確認し、mainへのマージ後、本番適用前に承認する。

本番デプロイにはGitHub Environmentsによる承認機能を候補とする。ただし、GitHubのプラン・リポジトリ公開設定による制約を確認し、利用できない場合は手動実行等で代替する。

ブランチ保護・必須チェックは段階的に導入する。パスによるワークフローのスキップと必須チェックの整合性に注意する。

&nbsp;

## 9\. 参考資料

- [GKE公式：外部LBとIngress](https://docs.cloud.google.com/kubernetes-engine/docs/tutorials/http-balancer)  
- [GKE公式：IngressのHTTPS](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/secure-traffic-management)  
- [GKE公式：ドメインと静的IP](https://docs.cloud.google.com/kubernetes-engine/docs/tutorials/configuring-domain-name-static-ip)  
- [Cloud Load Balancing料金](https://cloud.google.com/load-balancing/pricing)

## 変更履歴

| 日付 | 内容 |
| :---- | :---- |
| 2026-11-14 | GKE Standardゾーンクラスタ・Spot 1ノード、GKE Ingress、Cloud DNS、Artifact Registry、Cloud Storageを反映。LBは夜間に削除し、翌朝再作成する運用へ変更。静的IP・TLSのリスクと未決定事項を明記。 |
| 2026-11-14 | Git戦略（GitHub Flow、PR、コミット、モノレポ、.gitignore）を追加。ローカル環境を物理Ubuntu 24.04 LTS \+ kubeadm \+ Ansibleに修正。 |

&nbsp;