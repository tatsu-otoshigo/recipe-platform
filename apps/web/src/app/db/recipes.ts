import 'server-only';

import { pool } from './pool';

// 一覧用のSQLが返す1行分の型。登録日はSQLで整形した文字列として受け取る。
export type RecipeRow = {
  id: number;
  name: string;
  url: string;
  registered_on: string;
};

export async function listRecipes(): Promise<RecipeRow[]> {
  console.log('DB読み込み3')
  // 表示用の登録日は日本時間に変換する。並べ替えには時刻を含む登録日時を使い、
  // 同時刻に登録されたレシピはIDの大きい順に並べる。
  const result = await pool.query<RecipeRow>(`
    SELECT
      id,
      name,
      url,
      to_char(created_at AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM-DD') AS registered_on
    FROM public.recipes
    ORDER BY created_at DESC, id DESC
  `);

  // 取得した行を配列で返す。レシピが0件なら空配列になる。
  return result.rows;
}
