# Recipe Platform｜開発状況

更新日：2026-11-15

## 作業再開

- 作業場所は `~/projects/recipe-platform`。Webアプリは `apps/web/`。
- 現在地は Docker化。作業ブランチ `feature/dockerize-web` に Dockerfile とビルド対象の除外設定をコミット済み。
- 次にやることは、レビュー済みの `README.md` の Docker 手順をコミットし、T-013 の完了条件を確認すること。
- その後は、ローカル Docker でビルド・起動を確認する（T-015）。CI 設定（T-014）や残タスクの最新状況は [WBS](https://docs.google.com/spreadsheets/d/1kV2muDEzD8aQBC8XFpUk5PAskgaYr4bqnVAvRnkglN8/edit) を参照。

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

### 残っている確認事項

- T-011はリポジトリ作成・push済みだが、完了条件にあるcloneは未確認のためWBS上は進行中。
- 非公開リポジトリのrulesetは現行プランでは強制適用されない旨をGitHub画面で確認。PR経由の運用を継続する。

ローカルの作業ディレクトリ：

`~/projects/recipe-platform`

## 3. 次に実施すること

1. T-013：レビュー済みのREADMEのコンテナ利用手順をコミットし、Dockerfileと除外設定の用途を説明できることを確認する。
2. T-015：ローカルDockerでビルド・起動を検証する（T-014のCI設定は別途実施）。
3. WBSに従い、未決定のDB・API・受け入れ基準などを具体化する。

## 4. 開発上の注意点

- WBSを進捗管理の正本とする。
- 実装前に設計書を確認する。
- インフラ・DBの変更はユーザーが主体となる。
- ユーザーはアプリケーションの実装内容をレビューし、理解する。
- 完成を優先し、過剰な設計・最適化は避ける。
