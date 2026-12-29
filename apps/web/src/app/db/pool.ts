// クライアント側からこのファイルを読み込むと、Next.jsがエラーを出す。
import 'server-only';

import { Pool } from 'pg';

// 開発中はファイルの保存でモジュールが再読み込みされることがある。
// 再読み込み後も同じ接続プールを参照できるよう、保存先の型を定義する。
const globalForDb = globalThis as typeof globalThis & {
  recipePool?: Pool;
};

// 既存のプールがあれば再利用する。初回はpgが環境変数から接続設定を読み取る。
export const pool = globalForDb.recipePool ?? new Pool();

// 開発中の再読み込みで接続プールが増えないようにする。
if (process.env.NODE_ENV === 'development') {
  globalForDb.recipePool = pool;
}
