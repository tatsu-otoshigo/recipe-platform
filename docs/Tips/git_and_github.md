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
# コミットの履歴（今のブランチの親をたどったもの）
git log --oneline -3

# ブランチの分岐と統合をツリーで表示する
git log --graph --oneline --decorate --all

# 自分の操作の履歴（headがどこを指していたか）
git reflog
```

### リモートの変更を取り込む

```bash
#mainの状態を最新にしたいときは、mainにうつってから実行する
git swtich main

# これは毎日うったほうがいい。
# 最新のコミットをダウンロードし、リモート追跡ブランチ（origin/main）の位置を更新する。ローカルmainと作業中のファイルは変わらない。
git fetch origin

# mergeの前に作業中の変更があればstashする。


# 自分のブランチに未取り込みのmainのコミットを表示（何も出なければ取り込み不要）
git log --oneline HEAD..origin/main

# 取り込んだら必ずテストする。名称変更などrenameはここでしか見当たらない。



# git status 

# 3. 自分の現在位置（HEAD）から見て、origin/main に新しく増えているコミット一覧を確認
git log HEAD..origin/main --oneline

# mainブランチをorigin/mainまでfast-forwardで進める。
git merge --ff-only origin/main

# git fetchとgti mergeをまとめて実行する。
git pull --ff-only origin main

# --pruneは、リモートで削除されたブランチがあったら、ローカルのリモート追跡ブランチも消す
git pull --ff-only --prune

# 確認観点：git status で Your branch is up to date with 'origin/main'. と表示され、git branch -a でリモートから消えた origin/... が一覧から消えていれば完了です。
```

### 日々の作業＋コミット
```bash
# --- 毎日実施 ---
git status                         # まず未コミットの変更がないか確認
git switch main
git fetch origin --prune
git merge --ff-only origin/main    # または git pull --ff-only

# 作業中のブランチがある場合
git switch feature/xxx
git log --oneline HEAD..origin/main   # 未取り込みのmainの変更を確認
git merge origin/main                 # あれば取り込む → テスト／plan

# --- 作業の流れ ---
git switch -c feature/xxx

# ↓ ここを意味の単位ごとに繰り返す
git diff              # 作業ツリー ⇄ ステージ（add前の変更）
git add -p            # 必要な変更だけステージ
git diff --staged     # ステージ ⇄ 最新コミット（コミットされる中身）
git commit -m "なぜ変えたか"
git log --oneline -3  # コミットできたか確認

git push -u origin feature/xxx   # 初回のみ。2回目以降は git push
git status                       # リモートと同期できたか確認

# 除外設定が聞いているか確認する
git check-ignore -v apps/web/.next/
 
```


##  コンフリクト解消
いずれ必ず出てきます。慌てずに次の順で進めれば大丈夫です。
```bash

git status
# ファイル内の <<<<<<< ======= >>>>>>> を読んで、両方の意図を残すように編集
git add <file>
git commit                # merge の完了
git merge --abort         # 分からなくなったら、merge前の状態に戻せる

```

## 作業Hの割り込みがはいったとき
```bash
git stash # 作業中の変更を一時退避

git switch feature/xxx # 別ブランチで阿智王

git statsh pop # 退避した変更を戻す

```

## 本番の切り戻し
IaCでは「mainに入れた変更で問題が出たので戻したい」場面があります。そのときに使うのは reset ではなく revert です。打ち消すコミットを新しく作るので、履歴を書き換えずに安全に戻せます。
```bash
git revert <コミットID>   # その変更を打ち消すコミットを作る → PR → マージ
```

## GitHub側メモ
```bash
gh auth refresh --hostname github.com --scopes workflow #git pushがgithubに提示するOauthトークンに権限を追加
gh auth status --hostname github.com #トークンスコープ
```


## 復旧コマンド

### ローカルのmainに誤ってコミットした場合（push前）

目的は、誤コミットを作業ブランチに残し、ローカルのmainだけを誤コミット前の位置へ戻すこと。リポジトリのディレクトリで実行する。コミットを作り直す必要はない。

まず状態と履歴を確認する。

```bash
git status --short --branch
git fetch origin
git log -5 --oneline --decorate
git log --oneline origin/main..main
git log --oneline main..origin/main
```

- 現在のブランチがmainで、未コミット変更がないことを確認する。変更があれば先に退避する。
- `origin/main..main` に誤コミットが表示され、`main..origin/main` が空であることを確認する。
- 誤コミットがすでにリモートのmainへpushされている場合は、この手順で復旧しない。共有済みの履歴を強制pushで戻さず、revert等の対応を検討する。

今回の例では、誤コミットが `e62ba20`、その直前のコミットが `55b7d55` で、`origin/main` も `55b7d55` を指していた。

```text
復旧前：main → e62ba20 → 55b7d55 ← origin/main
```

次に、誤コミットの位置で作業ブランチを作成して切り替える。その後、mainを確認済みのコミットへ戻す。

```bash
# 以下のブランチ名・コミットIDは今回の実例。再利用時は実際の値に置き換える。
git switch -c feature/kubeadm-iac
git branch -f main 55b7d55
```

`git switch -c` は現在のコミットを指す新しいブランチを作り、そのブランチへ切り替える。`git branch -f main` はmainの指す位置だけを変更する。作業ブランチが誤コミットを保持しているため、変更内容は残る。必ずブランチ作成・切り替えの成功を確認してからmainを戻す。

```text
復旧後：feature/kubeadm-iac → e62ba20 → 55b7d55 ← main・origin/main
```

最後に結果を確認する。

```bash
git status --short --branch
git log -3 --oneline --decorate
git rev-list --left-right --count main...origin/main
git diff --stat main...HEAD
```

完了条件は、現在のブランチが作業ブランチで未コミット変更がなく、誤コミットを保持していること。今回の例ではmainとorigin/mainの差が `0 0` になり、`git diff --stat main...HEAD` に作業内容が表示される。ここまでの操作ではpushや再コミットは行わない。

### その他の復旧コマンド

```bash

# addを取り消したい
git restore --staged <file>

# 直前のコミットを直したい（push前）
git commit --amend
git reset --soft HEAD-1 # コミットだけ取り消す。ステージされたまま
git reset HEAD~1 # コミットとステージを取り消す（変更はファイルに残る）

git revert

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

