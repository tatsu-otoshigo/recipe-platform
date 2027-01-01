import { connection } from "next/server";
import { Suspense } from "react";
import { listRecipes } from "@/app/db/recipes";
// CSS Modules。styles.list のように書くと、page.module.css の .list が適用される。
// クラス名はビルド時に固有の名前へ変換されるため、ほかの画面のCSSと衝突しない。
import styles from "./page.module.css";

// サーバー側だけで実行される部品（Server Component）。
// async にできるので、DBの結果を await で待ってから画面を組み立てられる。
async function RecipeRows() {
  console.log('RecipeRows2()')
  // ビルド時ではなく、ページへのリクエストを受けてから以降の処理を実行する。
  // これにより、開くたびに最新のレシピを取得する。
  await connection();
  const recipes = await listRecipes();

  // 0件のときは空の一覧ではなく案内を出す。ここで return すると以降は実行されない。
  if (recipes.length === 0) {
    return <p>レシピはまだ登録されていません。</p>;
  }

  return (
    <ul className={styles.list}>
      {/* map は配列の各要素を変換する。ここではレシピ1件を <li> 1つに変換する。 */}
      {recipes.map((recipe) => (
        // key はReactが各行を見分けるための値。重複しない主キーの id を使う。
        <li key={recipe.id} className={styles.item}>
          {/* time は日付を表すHTML要素。dateTime は機械が読み取るための値。 */}
          <time dateTime={recipe.registered_on} className={styles.date}>
            {recipe.registered_on}
          </time>
          {/* {} 内の文字列はReactがエスケープするため、HTMLタグを含んでいても実行されない。 */}
          <p className={styles.name}>{recipe.name}</p>
          {/* 外部サイトへの移動なので、アプリ内の移動に使う next/link ではなく a を使う。 */}
          <a href={recipe.url} className={styles.link}>
            元レシピを開く
          </a>
        </li>
      ))}
    </ul>
  );
}

// /recipes を開いたときに表示されるページ本体。
// フォルダ名 recipes がURLになり、page.tsx の default export が画面になる。
export default function RecipesPage() {
  console.log('RecipePage2()')
  return (
    <main className={styles.main}>
      <h1>レシピ一覧</h1>
      {/* DBの結果を待つ間は fallback を表示し、取得できたら RecipeRows に差し替える。 */}
      <Suspense fallback={<p>読み込み中…</p>}>
        <RecipeRows />
      </Suspense>
    </main>
  );
}
