import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, waitForGridDrawn, withoutFilePickers } from "../helpers";

// 紹介ページの「アプリで開く」（?sample=）。本物の10万行は大きいので、取ってくる先を小さな CSV に置き換えて確かめる

const SMALL = "日付,商品,数量\n2026-12-01,りんご,3\n2026-12-02,みかん,5\n";

/** アプリを ?sample= 付きで開く。取ってきたサンプルの場所を requested に集める */
async function openWithSample(page: Page, query: string, status = 200): Promise<string[]> {
  await withoutFilePickers(page);
  const requested: string[] = [];
  await page.route("**/samples/**", (route) => {
    requested.push(decodeURIComponent(new URL(route.request().url()).pathname));
    return status === 200
      ? route.fulfill({ status, contentType: "text/csv", body: SMALL })
      : route.fulfill({ status, body: "" });
  });
  await page.goto(`/?debug&${query}`);
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  return requested;
}

// 初回の自動復旧案内は viewport.spec.ts で検証する。サンプル読み込みの通知とは分ける。
async function skipFirstRecoveryNotice(page: Page) {
  await page.addInitScript(() => localStorage.setItem("bluut.recoveryNotice:", "1"));
}

test("?sample= に一覧の名前があれば、アプリと同じ場所のサンプルを取ってきて開き、アドレスから ?sample= を消す", async ({ page }) => {
  await skipFirstRecoveryNotice(page);
  const requested = await openWithSample(page, "sample=sales-100k");
  await expect(page.getByTestId("book-name")).toHaveText("売上_10万行");
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 3列");
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 1, 1)).toBe("みかん");
  expect(requested).toEqual(["/samples/large/売上_10万行.csv"]);
  // 読み込み直しや「新規」でまた開かないよう、?sample= だけを消す
  expect(new URL(page.url()).search).toBe("?debug");
});

test(".bluut のサンプルも開ける。表がいくつあっても、そのまま開く", async ({ page }) => {
  await withoutFilePickers(page);
  const requested: string[] = [];
  await skipFirstRecoveryNotice(page);
  // ビルドの中の本物の 15_数式.bluut をそのまま使う
  page.on("request", (r) => {
    if (r.url().includes("/samples/")) requested.push(decodeURIComponent(new URL(r.url()).pathname));
  });
  await page.goto("/?debug&sample=formulas");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("book-name")).toHaveText("15_数式");
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveCount(4);
  expect(requested).toEqual(["/samples/15_数式.bluut"]);
  expect(new URL(page.url()).search).toBe("?debug");
});

for (const [col, issue, products] of [
  [1, "重複する値", ["ボールペン 黒", "ボールペン 赤"]],
  [2, "空", ["クリアファイル"]],
  [3, "不可視文字", ["ボールペン 黒", "ホッチキス"]],
  [6, "数式エラー", ["電卓"]],
] as const) {
  test(`健康診断のサンプルで「${issue}」の行だけに絞り込める`, async ({ page }) => {
    await page.goto("/?debug&sample=health");
    await expect(page.getByTestId("table-size")).toHaveText("6行 × 7列");
    await waitForGridDrawn(page);
    await clickCell(page, 0, col);
    await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyH");
    await page.getByTestId("data-check-menu").getByRole("button", { name: new RegExp(issue + "の " + products.length + " 行を見る") }).click();
    await expect(page.getByTestId("table-size")).toContainText(products.length + " / 6行を表示");
    for (const [row, product] of products.entries()) {
      await expect.poll(() => cellText(page, row, 0)).toBe(product);
    }
  });
}

test("一覧にない名前なら何も取ってこず、空のブックで始める。?sample= はアドレスから消す", async ({ page }) => {
  const requested = await openWithSample(page, "sample=../../secret.csv");
  await waitForGridDrawn(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(requested).toEqual([]);
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  expect(new URL(page.url()).search).toBe("?debug");
});

test("サンプルを取ってこられなければ、理由とダウンロードの道を知らせ、空のブックで始める", async ({ page }) => {
  await openWithSample(page, "sample=sales-100k", 404);
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await expect(page.getByRole("alert")).toContainText(
    "試し用のデータを取ってこられませんでした。紹介ページからダウンロードして、表の上にドロップしてください",
  );
  await waitForGridDrawn(page);
  expect(new URL(page.url()).search).toBe("?debug");
});
