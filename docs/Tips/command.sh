
# 開発用途限定。Webサーバを再起動（停止はctrl+Cかkillコマンド）
npm run dev

# ビルド
npm run build

# 起動
npm run start

# Next.jsのサーバーの起動確認
pgrep -afl 'next-server|next dev'

# TCPの3000番ポートの待ち受け中のプロセスを一覧表示（-n p）
lsof -nP -iTCP:3000 -sTCP:LISTEN

# プロセスを停止（sigterm）
kill <pid>
kill -15 <pid>

# カーネルが強制終了（sigkill）
kill -9 <pid>

# 文字列検索
grep -rnE "string A |string B" folder/

### SQL

# DBに対話的に接続（コンテナ内のpsqlを使う。ホストへのインストールは不要）
docker exec -it recipe-db psql -X -U recipe -d recipe_db

# 主キー（id）を指定して1件だけ削除する
DELETE FROM public.recipes
WHERE id = 1
RETURNING id;

# トランザクション
BEGIN; # 開始
COMMIT; # 確定
ROLLBACK; # 取り消し 

### Docker
docker stop <コンテナ名> #停止

docker top recipe-db                 # コンテナ内のプロセス一覧
### 動作確認（出力はhttpsコードだけ）

#NW
curl -s -o /dev/null -w '%{http_code}\n' \
  http://localhost:3000/recipes

# 同時に20アクセス
for i in {1..20}; do curl -s -o /dev/null http://localhost:3000/recipes & done; wait