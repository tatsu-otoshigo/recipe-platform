FROM node:22-bookworm-slim

WORKDIR /app

# コンテナイメージの作業ディレクトリに、ビルドコンテキストの以下ファイルをコピー
COPY package*.json ./

# コンテナイメージのビルド中に、node.jsの依存パッケージのインストール
RUN npm ci

# ホストPCのビルドコンテキスト全体から、コンテナイメージ内の/appへコピー
# ビルドはしていない。
COPY . .

# Next.jsアプリをビルド
RUN npm run build

EXPOSE 3000

# コンテナ起動時にアプリを実行
CMD ["npm", "run", "start"]



