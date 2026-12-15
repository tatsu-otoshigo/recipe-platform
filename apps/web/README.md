# Recipe Platform のWebアプリ

Next.jsのApp RouterでURLとページを対応付け、Reactで画面を作る。画面とサーバー側の処理はTypeScriptで記述する。使用するバージョンは [package.json](package.json) と [package-lock.json](package-lock.json) で確認できる。

## 起動と確認

リポジトリルートから実行する。

```bash
cd apps/web
npm ci
npm run dev
```

[トップページ](http://localhost:3000/) に「Recipe Platform」と「夫婦で共有するレシピ管理アプリ」が表示されれば起動確認は完了。現在のトップページは固定表示で、DB接続は不要。変更後は `apps/web` で `npm run lint` と `npm run build` を実行する。

## どこからコードを読むか

| 確認すること | ファイル |
|---|---|
| ブラウザのタブに出るタイトルやページ共通の構造 | [src/app/layout.tsx](src/app/layout.tsx) |
| `/` で表示する見出しと本文 | [src/app/page.tsx](src/app/page.tsx) |
| 画面全体の色や余白 | [src/app/globals.css](src/app/globals.css) |

## 次に作るレシピ一覧

最初は `src/app/recipes/page.tsx` からサーバー側のDB読み取り関数を呼び、ダミーデータで一覧を表示する。登録日、料理名、元ページへのリンクを確認する。スマートフォン幅では、長い料理名でも横スクロールせずにリンクを開けるかを試す。

検索を実装したら、次の順で「照り焼き」を探す操作を追う。

1. ブラウザの開発者ツールでNetworkを開き、検索してからページを再読み込みする。`/recipes` のリクエストでクエリ `q` が「照り焼き」になっていることを確認する。
2. ページのサーバー側処理で `searchParams` から検索語を取得し、DB読み取り関数に渡す箇所をたどる。
3. PostgreSQLに対して同じ条件で取得したダミーデータと画面の件数・並び順を比べる。SQLの実行はサーバー側で行う。

[画面・入力チェック・DBアクセスの設計](../../docs/overview/application-design.md) · [ローカルのデプロイ手順](../../docs/Tips/deploy_conatiner.md)
