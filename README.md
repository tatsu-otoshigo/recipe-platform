# Recipe Platform

Google Cloud上で動作するレシピ管理・献立提案Webアプリ。

## 目的

- 実用的なWebアプリケーションの開発
- クラウドネイティブ・IaC・CI/CD・SREの学習

## 技術スタック

- Next.js / TypeScript
- PostgreSQL
- Kubernetes（GKE / kubeadm）
- Terraform / Ansible
- GitHub Actions


## ディレクトリ構成
recipe-platform/
├── apps/
│   └── web/         # Next.jsアプリ
├── docs/            # 設計書・ADR
├── AGENTS.md        # Codex向け開発ルール
└── README.md


## ローカル開発環境
cd apps/web
npm ci
npm run dev

ブラウザからアクセス：
http://localhost:3000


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