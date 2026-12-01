# Recipe Platform｜開発状況

更新日：2026-12-01

## 作業再開

- 作業場所は `~/projects/recipe-platform`。Webアプリは `apps/web/`。
- [PR #4](https://github.com/tatsu-otoshigo/recipe-platform/pull/4) は GitHub の `main` にマージ済み（`068b2ba`）。次回から再開ルールやGitのTipsは別PRにまとめる。

### 次のタスク

次の着手対象は **T-066のcontainerd導入**。2026-12-01に両VMの①OS設定は完了確認済み。Kubernetesツール導入も残っているため、T-066全体は進行中。

①OS設定は [infra/ansible](infra/ansible/README.md) へAnsible化済み。構文チェックと両VMのチェックモードは成功（両VMとも `changed=0 failed=0`）。実適用・再適用と未設定VMからの構築は未検証。次回以降のOS設定はこのPlaybookで管理する。

| 段階 | 作業の目的 | 何をするか | 今の状態 | 完了条件 |
|---|---|---|---|---|
| T-013 Docker化の準備 | Webアプリのコンテナ化に必要なファイルの役割を理解する | PR #4のDockerfile・除外設定・READMEを確認する | 完了。PR #4 でマージ済み。2026-11-29 にユーザーの説明で3ファイルの用途を確認 | Dockerfile・.gitignore・READMEがコミットされ、それぞれの用途を説明できる |
| T-015 ローカルDockerで起動確認 | 手元でREADMEの手順を再現できることを確かめる | ビルド・起動し、ローカルからトップページにアクセスする | 完了。ビルド・起動コマンドの履歴と、同じイメージIDの `recipe-web:v1.2.0` が HTTP 200 を返すことを確認済み | `docker build` と `docker run` が成功し、`http://localhost:3000` でトップページが表示される |
| **T-014 PR・CIチェック設定** | PRごとに確認を自動で実行できるようにする | 更新した `main` を起点に、GitHub ActionsでPR時に実行するCIチェックを設定する | 完了。[PR #5](https://github.com/tatsu-otoshigo/recipe-platform/pull/5) で [Web CI](https://github.com/tatsu-otoshigo/recipe-platform/actions/runs/46219744713) が起動し、依存関係のインストール・Lint・Build が成功。PR は `main` にマージ済み（`ee574c7`） | PRを作成し、定義したCIチェックがGitHub上で実行される |

全タスクと最新の進捗は [WBS](https://docs.google.com/spreadsheets/d/1kV2muDEzD8aQBC8XFpUk5PAskgaYr4bqnVAvRnkglN8/edit) を参照。

## 1. 現在のフェーズ

要件定義・基本設計の詳細化と開発環境整備を進めている段階。T-012のNext.js / TypeScript最小アプリ作成を完了した。

### これまでに決定したこと

- Next.js / TypeScript / PostgreSQLを採用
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
