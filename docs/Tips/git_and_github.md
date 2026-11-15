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
```

- `git fetch` は取得のみで、作業ブランチは変更しない。
- `--ff-only` は、fast-forward できる場合だけ取り込む。
  - マージコミットを作らず、ブランチの指す位置を先に進める。
  - 履歴が分岐していて fast-forward できない場合は、取り込まずにエラーで止まる。意図しないマージを防げる。
