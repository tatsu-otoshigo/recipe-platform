# Recipe Platform｜開発状況

更新日：2026-11-29

## 作業再開

- 作業場所は `~/projects/recipe-platform`。Webアプリは `apps/web/`。
- [PR #4](https://github.com/tatsu-otoshigo/recipe-platform/pull/4) は GitHub の `main` にマージ済み（`068b2ba`）。次回から再開ルールやGitのTipsは別PRにまとめる。

### 次のタスク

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

### ローカルKubernetes環境：VMディスク準備

- 2026-11-29のユーザー操作ログをレビューし、Ubuntu Noble cloud imageのSHA-256照合が `OK` であることを確認。
- `CP-1.qcow2`・`Worker-1.qcow2` の仮想容量がともに30GiB、所有者・グループが `libvirt-qemu:kvm`、権限が `0640` であることを確認。
- 再構築コマンドを [kubeadm構築手順](docs/Tips/kubeadm-k8s-deploy.md#24-vmディスクとcloud-init設定ディスクを準備する) に反映。VM起動・SSH接続・VM内のファイルシステム容量は未確認で、VM作成段階は未完了。
- 設定ISO2枚を再確認し、XMLの参照先への配置、ISO9660形式・`cidata`ラベル、最新user-dataとVMごとのmeta-dataとの内容一致を確認。公開鍵の形式・`~/.ssh/id_ed25519.pub`との一致・cloud-initスキーマも確認済み。配置済みISOは `0640 libvirt-qemu:kvm` に修正済みであることをホスト上で確認。保存先ディレクトリは引き続き `0711 libvirt-qemu:kvm` で、定義どおりの `0711 root:root` への修正が残っている。所有者を戻すコマンドを構築手順書へ追記。VM起動・SSH接続は未確認。

### 残っている確認事項

- 非公開リポジトリのrulesetは現行プランでは強制適用されない旨をGitHub画面で確認。PR経由の運用を継続する。

ローカルの作業ディレクトリ：

`~/projects/recipe-platform`

## 3. 開発上の注意点

- WBSを進捗管理の正本とする。
- 実装前に設計書を確認する。
- インフラ・DBの変更はユーザーが主体となる。
- ユーザーはアプリケーションの実装内容をレビューし、理解する。
- 完成を優先し、過剰な設計・最適化は避ける。
