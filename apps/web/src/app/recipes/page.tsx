import { connection } from "next/server";
import { Suspense } from "react";
import { listRecipes } from "@/app/db/recipes";

// ページへのリクエストを受けてから、サーバー側で最新のレシピを取得する。
async function RecipeRows() {
  await connection();
  const recipes = await listRecipes();

  // psqlの結果と各項目を照合できるよう、確認用に配列を整形して表示する。
  return <pre style={{ overflowX: "auto" }}>{JSON.stringify(recipes, null, 2)}</pre>;
}

export default function RecipesPage() {
  return (
    <main>
      <h1>レシピ一覧</h1>
      {/* DBからの取得を待つ間は、見出しと読み込み状況を表示する。 */}
      <Suspense fallback={<p>読み込み中…</p>}>
        <RecipeRows />
      </Suspense>
    </main>
  );
}
