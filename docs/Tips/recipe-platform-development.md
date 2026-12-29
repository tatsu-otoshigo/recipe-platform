# recipe-platform開発手順

ホストPCでNext.jsを起動し、Dockerで動かすPostgreSQLのダミーデータをブラウザに一覧表示するところまでを最初の区切りにする。[アプリケーション設計書の第10章](../overview/application-design.md#10-未決定事項実装順序)に沿って機能を追加する。

| 段階 | 作業の目的 | 何をするか | 今の状態 | 完了条件 |
|---|---|---|---|---|
| 1. Webの起動 | 画面の変更を手元で確認する | 開発サーバーを起動し、トップページを見る | 固定ページを実装済み | ブラウザに「Recipe Platform」と「夫婦で共有するレシピ管理アプリ」が表示される |
| 2. DBの準備 | ホストからSQLを実行できるようにする | PostgreSQLに名前付きボリュームを付けて起動し、接続を確認する | 完了。ホストからのSQL実行を確認済み | ホストの `psql` で `SELECT 1` が `1` を返す |
| 3. テーブルの準備 | 保存したレシピを再利用できるようにする | テーブルの作成手順をコード化し、ダミーデータを入れる | 初回作成・3件の永続化を確認済み | 同じボリュームでコンテナを作り直しても、同じレシピを取得できる |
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

[設計書の第7章](../overview/application-design.md#7-データ設計)に沿って、空の開発DBで初回作成を行う。ホストのリポジトリ直下で同じBashを使う。既存の `recipes` に検証用の3件がある場合は、[一覧を表示する](#一覧を表示する)へ進む。登録を繰り返すと重複する。

### 初回のSQLを適用する

```bash
db_args=(-X -h 127.0.0.1 -p 5432 -U recipe -d recipe_db -W)
migration=apps/web/src/app/db/migrations/001_create_recipes.sql
psql "${db_args[@]}" -c '\dt public.*'
```

`recipes` がないことを確認してから、[初回のSQL](../../apps/web/src/app/db/migrations/001_create_recipes.sql)を1トランザクションで適用する。SQLエラー時は処理を止めて変更をロールバックする。

```bash
psql "${db_args[@]}" -v ON_ERROR_STOP=1 -1 -f "$migration"
psql "${db_args[@]}" -c '\d public.recipes'
```

`id` が自動採番の主キー、`name` と `url` が必須、`created_at` が必須で既定値が `CURRENT_TIMESTAMP` であることを確認する。

### ダミーデータを登録して保存する

`psql "${db_args[@]}"` で接続し、次のSQLを1回実行する。3行のIDがそれぞれ異なり、全行に登録日時が入ることを確認し、`\q` でBashに戻る。

```sql
INSERT INTO public.recipes (name, url)
VALUES
    ('鶏の照り焼き', 'https://example.com/recipes/chicken'),
    ('野菜スープ', 'https://example.com/recipes/soup'),
    ('親子丼', 'https://example.com/recipes/oyakodon')
RETURNING id, name, url, created_at;
```

一覧画面と同じ登録日時の降順、同時刻ならIDの降順で保存する。ヘッダーと3行を確認し、比較が終わるまで書き込みを止める。

```bash
check_dir=$(mktemp -d)
echo "$check_dir"
list_sql='SELECT id, name, url, created_at FROM public.recipes ORDER BY created_at DESC, id DESC;'
psql "${db_args[@]}" --csv -c "$list_sql" -o "$check_dir/before.csv"
cat "$check_dir/before.csv"
```

### コンテナを作り直して比較する

開発用DBを一時停止する。ボリュームの使用者が `recipe-db` だけで、保存先が `recipe-db-data /var/lib/postgresql`、イメージが `postgres:18.7-bookworm` であることを確認する。`recipe-db-before` が残っている場合は、先に前回の検証状況を確認する。

```bash
docker ps -a --filter volume=recipe-db-data
docker inspect recipe-db --format '{{.Config.Image}} {{range .Mounts}}{{.Name}} {{.Destination}}{{end}}'
docker ps -a --filter 'name=^/recipe-db-before$'
```

元のコンテナを停止して改名する。`recipe-db-before` が `Exited` になったことを確認する。

```bash
docker stop recipe-db
docker rename recipe-db recipe-db-before
docker ps -a --filter name=recipe-db
```

初期化済みのボリュームを使い、同じイメージで新しいコンテナを起動する。新旧コンテナは同じDBを共有するので、同時に起動しない。接続には元のDBパスワードを使う。

```bash
docker run -d --name recipe-db \
  -v recipe-db-data:/var/lib/postgresql \
  -p 127.0.0.1:5432:5432 \
  postgres:18.7-bookworm

docker ps -a --filter name=recipe-db
docker inspect recipe-db --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}'
pg_isready -h 127.0.0.1 -p 5432 -U recipe -d recipe_db
```

新しい `recipe-db` が `Up` で同じ保存先を使い、接続を受け付けていれば、再投入せずに同じSQLを実行する。前後のCSVに3行ずつデータがあることを確認する。

```bash
psql "${db_args[@]}" --csv -c "$list_sql" -o "$check_dir/after.csv"
cat "$check_dir/after.csv"
diff -u "$check_dir/before.csv" "$check_dir/after.csv"
echo $?
```

2026-12-29の検証では差分が空で終了コードは `0`。コンテナIDが変わっても、3件のID・料理名・URL・登録日時がすべて一致した。

## 一覧を表示する

ホストのBashで次を実行し、画面と照合するための3件を確認する。登録日は日本時間で表示する。DBから取得する順序は元の登録日時とIDで決める。

```bash
psql -X -h 127.0.0.1 -p 5432 -U recipe -d recipe_db -W -c "
  SELECT id, name, url, to_char(created_at AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM-DD') AS registered_on
  FROM public.recipes
  ORDER BY created_at DESC, id DESC;"
```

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
