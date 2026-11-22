# Git / GitHub コマンド Tips

Git と GitHub CLI(`gh`)でよく使うコマンドのメモ。

## 目次

- [GitHub CLI (`gh`)](#github-cli-gh)
- [Git](#git)

## GitHub CLI (`gh`)

### ログイン状態の確認

```bash
gh auth status
```

- ログイン中のアカウント、ホスト、トークンのスコープを確認できる。
- 操作前に「どのアカウントで作業しているか」を確認する。

### リポジトリ一覧の表示

```bash
gh repo list
```

- ログイン中のアカウントのリポジトリを一覧表示する。
- 他のユーザーや Organization を指定する場合は `gh repo list <OWNER>` を使う。

## Git

### リモートリポジトリの確認と追加

```bash
# 登録済みのリモートを確認する
git remote -v

# リモートを追加する
git remote add origin https://github.com/OWNER/recipe-platform.git
```

- `OWNER` は実際のアカウント名または Organization 名に置き換える。
- 追加後に `git remote -v` を再実行し、URL が正しいことを確認する。

### コミット履歴の確認

```bash
# ブランチの分岐と統合をツリーで表示する
git log --graph --oneline --decorate --all
```

### リモートの変更を取り込む

```bash
# リモートの最新コミットを取得し、origin/main の追跡ブランチを更新する
git fetch origin

# 取得済みの origin/main を、現在のブランチに fast-forward で取り込む
git merge --ff-only origin/main

# 作業ツリー（今編集しているファイル） ⇄ ステージングエリア（git add 済みの状態）
git diff 

# 比較対象: ステージングエリア ⇄ 直前の最新コミット（HEAD）
git diff --cached

# どのファイルが、どれくらい変更されたか（変更の統計・サマリー）」をひと目で把握する
git diff --stat


# 除外設定が聞いているか確認する
git check-ignore -v apps/web/.next/

# ブランチ削除
git branch -d feature/xxxx
 


```

- `git fetch` は取得のみで、作業ブランチは変更しない。
- `--ff-only` は、fast-forward できる場合だけ取り込む。
  - マージコミットを作らず、ブランチの指す位置を先に進める。
  - 履歴が分岐していて fast-forward できない場合は、取り込まずにエラーで止まる。意図しないマージを防げる。


## Codex
まっｔ
状況確認
/status 

codexを終了する操作で、会話（セッション）は継続。
/quit

要点を引き継いで使用済みコンテキスト量を圧縮
/compact


新しい会話に切り替える
/new

権限を切り替える
/permissions

/streamline 
codexの表示設定を変える


## tyoescript
```bash
# 最新版の create-next-app という生成ツールを、必要ならダウンロードして実行し、apps/web にアプリを作る
npx create-next-app@latest apps/web \
  --typescript \
  --eslint \
  --app \
  --src-dir \
  --no-tailwind \
  --use-npm \
  --import-alias "@/*" \
  --disable-git

# コード上の問題を検査する
npm run lin

#本番用の成果物を作成し、型の問題やビルドがないかチェックする
npm run build
```

apps/web/
├── src/app/
│   ├── page.tsx         # トップページの表示内容
│   ├── layout.tsx       # 全ページ共通の外枠
│   ├── globals.css      # アプリ全体のCSS
│   ├── page.module.css  # トップページ用のCSS
│   └── favicon.ico      # ブラウザのタブのアイコン
├── public/              # URLから参照できる画像など
├── package.json         # 依存パッケージ・実行コマンド
├── package-lock.json    # 依存パッケージのバージョン記録
├── tsconfig.json        # TypeScriptの設定
├── eslint.config.mjs    # コード検査の設定
├── next.config.ts       # Next.jsの設定



## Linux系
```bash

# nextのプロセスを確認する
pgrep -af next

# 特定のプロセスの挙動を確認する
top -d 1 -p 121519,121531



```

