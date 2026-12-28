# Recipe Platform

夫婦でレシピを保存し、スマートフォンから検索して元の投稿を開けるWebアプリを開発しています。Google Cloudへの公開を予定し、献立提案は後続の機能とします。

## 目的

- 実用的なWebアプリケーションの開発
- クラウドネイティブ・IaC・CI/CD・SREの学習

## 技術スタック

- Next.js（App Router） / React / TypeScript
- PostgreSQL
- Kubernetes（GKE / kubeadm）
- Terraform / Ansible
- GitHub Actions


## ディレクトリ構成

```text
recipe-platform/
├── apps/
│   └── web/         # Next.jsアプリ
├── docs/            # 設計書・ADR
├── AGENTS.md        # Codex向け開発ルール
└── README.md
```


## ローカル開発環境

```bash
cd apps/web
npm ci
npm run dev
```

[トップページ](http://localhost:3000) で「Recipe Platform」の表示を確認します。レシピ一覧とDB接続は次の実装対象です。

[recipe-platform開発手順](docs/Tips/recipe-platform-development.md) · [PostgreSQLの構築・再開手順](docs/Tips/postgresql.md) · [Web開発ガイド](apps/web/README.md) · [要件定義](docs/overview/requirements.md) · [概要設計](docs/overview/overview.md) · [アプリケーション設計](docs/overview/application-design.md)


## Dockerによるビルド、コンテナ起動

```bash
#ビルド
docker build -t recipe-web:v1.2.0 ./apps/web

# 一時的な確認用途でコンテナ起動（イメージから新しくコンテナを作り直す）
docker run --rm -p 3000:3000 recipe-web:v1.2.0

# アクセス
curl http://localhost:3000
```

# コンテナ停止
```bash
docker stop {コンテナ ID}

# 停止確認
docker ps
```