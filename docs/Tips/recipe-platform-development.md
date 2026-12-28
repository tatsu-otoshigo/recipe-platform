# recipe-platform開発手順

ホストPCでNext.jsを起動し、Dockerで動かすPostgreSQLのダミーデータをブラウザに一覧表示するところまでを最初の区切りにする。[アプリケーション設計書の第10章](../overview/application-design.md#10-未決定事項実装順序)に沿って機能を追加する。

| 段階 | 作業の目的 | 何をするか | 今の状態 | 完了条件 |
|---|---|---|---|---|
| 1. Webの起動 | 画面の変更を手元で確認する | 開発サーバーを起動し、トップページを見る | 固定ページを実装済み | ブラウザに「Recipe Platform」と「夫婦で共有するレシピ管理アプリ」が表示される |
| 2. DBの準備 | ホストからSQLを実行できるようにする | PostgreSQLに名前付きボリュームを付けて起動し、接続を確認する | コンテナとボリュームを作成済み。SQLの結果は未確認 | ホストの `psql` で `SELECT 1` が `1` を返す |
| 3. テーブルの準備 | 保存したレシピを再利用できるようにする | テーブルの作成手順をコード化し、ダミーデータを入れる | 着手前 | 同じボリュームでコンテナを作り直しても、同じレシピを取得できる |
| 4. 一覧表示 | 保存したレシピから元ページを開く | Next.jsのサーバー側でDBを読み、一覧を表示する | 着手前 | 登録日・料理名・URLがSQLの結果と一致し、リンクを開ける |

## Webを起動する

ホストPCでNode.jsとnpmを使う。Node.jsのバージョンは[Web CI](../../.github/workflows/ci-web.yml)と同じ22系に揃える。リポジトリ直下から実行する。

```bash
cd apps/web
npm ci
npm run dev
```

`npm ci` は初回や依存関係の変更時に、ロックファイルに従ってパッケージをインストールする。開発サーバーを起動したまま、ブラウザで [トップページ](http://localhost:3000/) を開き、「Recipe Platform」と「夫婦で共有するレシピ管理アプリ」を確認する。DBの作業はホストの別端末で進める。

画面の見出しは [page.tsx](../../apps/web/src/app/page.tsx)、共通の構造は [layout.tsx](../../apps/web/src/app/layout.tsx) にある。固定ページはDBを停止していても表示できる。

## DBを準備する

[PostgreSQLの構築・再開手順](postgresql.md)で `recipe-db` の状態を確認する。起動済みなら[保存先と接続先の確認](postgresql.md#保存先と接続先を確認する)から進め、ホストから `SELECT 1` を実行する。

## レシピテーブルを準備する

ここからは実装予定。[設計書の第7章](../overview/application-design.md#7-データ設計)を参照し、次の順で検証する。

1. `recipes` に `id`、`name`、`url`、`created_at` を定義する。空の開発DBに同じ構造を作れるよう、作成手順をGitで管理する。
2. 料理名とURLが異なるダミーデータを複数件登録する。下のSQLで取得し、件数と各行の値を控える。
3. 保存先が `recipe-db-data` であることを確認し、開発用コンテナをそのボリュームで作り直す。[同じボリュームで作成する手順](postgresql.md#同じボリュームで作成する)を参照する。再投入せずに同じSQLを実行し、作り直す前の結果と比較する。

```sql
SELECT id, name, url, created_at
FROM recipes
ORDER BY created_at DESC, id DESC;
```

## 一覧を表示する

1. Next.jsのサーバー側にレシピを取得する処理を作る。DBの接続情報はサーバー側で管理する。
2. `apps/web/src/app/recipes/page.tsx` を作成する。Next.jsはこのファイルを `/recipes` の画面として扱う。取得した各行について、登録日を日本時間の `YYYY-MM-DD` で表示し、料理名と元ページへのリンクを並べる。
3. ブラウザで `http://localhost:3000/recipes` を開き、SQLの結果と件数・並び順・各項目を照合する。スマートフォン幅でも長い料理名が収まり、元ページを開けることを確認する。

## 変更を確認する

開発サーバーを `Ctrl+C` で停止し、`apps/web` で実行する。Lintとビルドが両方とも終了コード0で完了することを確認する。

```bash
npm run lint
npm run build
```

一覧の次は登録、料理名検索、編集・削除の順で進める。[Web開発ガイド](../../apps/web/README.md)に検索時の処理の追い方、[アプリケーション設計書](../overview/application-design.md)の第10章に各操作の完了条件がある。
