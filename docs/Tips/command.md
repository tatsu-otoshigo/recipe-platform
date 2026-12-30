# ローカル開発でよく使うコマンド

必要な行を選んで使うメモ。`<PID>` や `<コンテナ名>` は実際の値に置き換える。

## Next.js

`apps/web` で実行する。

```bash
# 開発サーバーを起動（開発用途限定。停止はCtrl+Cかkillコマンド）
npm run dev

# ビルド
npm run build

# ビルドした結果を起動
npm run start
```

## プロセスとポート

```bash
# Next.jsのサーバーの起動確認
pgrep -afl 'next-server|next dev'

# TCPの3000番ポートで待ち受け中のプロセスを一覧表示（-n: IPアドレスを名前に変換しない、-P: ポート番号を名前に変換しない）
lsof -nP -iTCP:3000 -sTCP:LISTEN

# プロセスに終了を依頼する（SIGTERM。次の2つは同じ意味）
kill <PID>
kill -15 <PID>

# カーネルが強制終了する（SIGKILL。通常のkillで止まらないときだけ使う）
kill -9 <PID>
```

## 文字列検索

```bash
# string A または string B を含む行を、ファイル名と行番号付きで表示
grep -rnE "string A|string B" folder/
```

## Docker

```bash
# DBのコンテナを起動
docker start recipe-db

# コンテナを停止
docker stop <コンテナ名>

# コンテナ内のプロセス一覧
docker top recipe-db
```

## SQL

DBに対話的に接続する。コンテナ内の `psql` を使うため、ホストへのインストールは不要。

```bash
docker exec -it recipe-db psql -X -U recipe -d recipe_db
```

主キー（`id`）を指定して1件だけ削除する。トランザクション内で結果を確認してから、確定か取り消しのどちらか一方を実行する。

```sql
BEGIN;                                  -- 開始
DELETE FROM public.recipes WHERE id = 1 RETURNING id;
-- 結果を確認して、どちらか一方を実行する
COMMIT;                                 -- 確定
-- ROLLBACK;                            -- 取り消し
```

## 動作確認

```bash
# HTTPステータスコードだけを表示
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/recipes

# 同時に20アクセス
for i in {1..20}; do curl -s -o /dev/null http://localhost:3000/recipes & done; wait
```

`200` でも画面はエラーの場合がある。ステータスに加えて、ブラウザの表示や開発サーバーのログも確認する。
