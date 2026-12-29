# ホストPCのDockerでPostgreSQLを準備する

[recipe-platform開発手順](recipe-platform-development.md)のDB準備で使う。UbuntuホストのBashで実行する。DockerとPostgreSQLクライアント（`pg_isready`、`psql`）を使う。ホストから `recipe_db` に接続して `SELECT 1` が1行の `1` を返せば完了。

## 開始位置を確認する

```bash
docker context show
docker ps -a --filter 'name=^/recipe-db$'
docker volume ls --filter 'name=^recipe-db-data$'
```

ローカルのDocker（実習時は `default`）を操作していることを確認する。

| 確認結果 | 次の操作 |
|---|---|
| `recipe-db` が `Up` | [保存先と接続先を確認する](#保存先と接続先を確認する) |
| `recipe-db` が `Exited` または `Created` | [既存のコンテナを起動する](#既存のコンテナを起動する) |
| コンテナもボリュームもない | [初回にコンテナを作成する](#初回にコンテナを作成する) |
| `recipe-db-data` だけが残っている | 以前のDBを引き継ぐ場合は、使用していたイメージと保存先を確認してから[同じボリュームで作成する](#同じボリュームで作成する) |

## 既存のコンテナを起動する

```bash
docker start recipe-db
docker ps -a --filter 'name=^/recipe-db$'
```

`Up` になったら[保存先と接続先を確認する](#保存先と接続先を確認する)。すぐに停止した場合は[起動ログを確認する](#起動ログを確認する)。

## 初回にコンテナを作成する

ホストのTCPポート5432が空いていることを確認する。

```bash
ss -ltn 'sport = :5432'
```

`ss` の出力に待ち受け行があれば、先に使用中のサービスを確認する。空いていれば、実習で使ったイメージを取得する。

```bash
docker pull postgres:18.7-bookworm
```

### 同じボリュームで作成する

初回は `docker run` の `-v` で名前付きボリューム `recipe-db-data` も作成される。PostgreSQL 18のデータディレクトリ `/var/lib/postgresql/18/docker` を含む親ディレクトリをマウントする。ホスト側はループバックアドレスに限定する。

初回は開発用の新しいパスワードを入力する。初期化済みのボリュームを再利用する場合は以前のパスワードを使う。初期化時の環境変数を変更しても既存のDBユーザーのパスワードは更新されない。

```bash
# 対話でパスワードを入力し、Dockerに環境変数名で渡す
read -rs -p 'PostgreSQL password: ' POSTGRES_PASSWORD
printf '\n'
export POSTGRES_PASSWORD

docker run -d --name recipe-db \
  -e POSTGRES_USER=recipe \
  -e POSTGRES_DB=recipe_db \
  -e POSTGRES_PASSWORD \
  -v recipe-db-data:/var/lib/postgresql \
  -p 127.0.0.1:5432:5432 \
  postgres:18.7-bookworm

unset POSTGRES_PASSWORD
```

`unset` でシェルの変数を消した後もコンテナの設定にはパスワードが残る。設定の確認・共有には次のように必要な項目だけを出力する。

## 保存先と接続先を確認する

```bash
docker inspect recipe-db --format '{{range .Mounts}}{{println .Type .Name .Destination}}{{end}}'
docker port recipe-db 5432/tcp
pg_isready -h 127.0.0.1 -p 5432 -U recipe -d recipe_db
```

上から順に次の結果を確認する。

```text
volume recipe-db-data /var/lib/postgresql
127.0.0.1:5432
127.0.0.1:5432 - accepting connections
```

起動直後は初期化に時間がかかることがある。数秒後にもう一度 `pg_isready` を実行しても応答がなければ、[起動ログを確認する](#起動ログを確認する)。

## ホストからSQLを実行する

`pg_isready` は接続を受け付けているかを調べる。次にホストの `psql` でパスワードを入力し、ユーザー `recipe` でSQLを実行できることを確かめる。

```bash
psql -X -h 127.0.0.1 -p 5432 -U recipe -d recipe_db -W -c 'SELECT 1;'
```

```text
 ?column?
----------
        1
(1 row)
```

2026-12-29にホストの端末から上記のコマンドを実行し、`1` が1行返ることを確認した。

`fe_sendauth: no password supplied` が出た場合は、パスワードを対話入力できる端末で再実行する。入力中は文字が表示されない。

この結果が得られたら、[レシピテーブルの準備](recipe-platform-development.md#レシピテーブルを準備する)へ進む。

## 起動ログを確認する

```bash
docker ps -a --filter 'name=^/recipe-db$'
docker logs --tail 50 recipe-db
```

`Exited` の場合は終了コードと停止直前のログを照合する。初回は初期化用のサーバーが一度停止するため、初期化完了後に `database system is ready to accept connections` が出ているかを確認する。

## 作業を終えるとき

```bash
docker stop recipe-db
docker ps -a --filter 'name=^/recipe-db$'
```

`Exited` を確認する。次回は同じコンテナを `docker start recipe-db` で起動できる。
