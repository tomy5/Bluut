import { expect, test, type Page } from "../fixtures";
import { csv, importCsv, openApp, waitForGridDrawn } from "../helpers";

// 右のパネルを開け閉めしても、表が左右に動かない（閉じて広くなったら、右に空いた分は空白で見せる）
// 20列：偶数番目（0, 2, …）はテキスト、奇数番目は数値
const HEAD = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? `文${i}` : `数${i}`)).join(",");
const ROW = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? `あ${i}` : `${i}`)).join(",");
const DATA = `${HEAD}\n${ROW}\n${ROW}\n`;

const panel = (page: Page) => page.getByRole("complementary", { name: "右パネル", exact: true });
const scrollX = (page: Page) => page.evaluate(() => window.__frogel!.grid!.scrollPosition.x);
const select = (page: Page, col: number) =>
  page.evaluate((c) => window.__frogel!.grid!.select({ anchor: { row: 0, col: c }, focus: { row: 0, col: c } }), col);

/** 右サイドパネルを開く・閉じる（テキストの列に移っても自動では開かない。ディスカッション #109） */
const openPanel = (page: Page) => page.getByTestId("panel-expand").click();
const collapsePanel = (page: Page) => page.getByRole("button", { name: "右パネルを閉じる" }).click();

/** パネルの開け閉めで表の広さが変わり終わるのを待つ */
const frames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("広い表.csv", DATA));
  await waitForGridDrawn(page);
});

test("右端までスクロールしてから右サイドパネルを閉じても、表は左右に動かない。左へスクロールすれば右の空きは詰まる", async ({ page }) => {
  // 右端から2番目のテキストの列を選んで、パネルを開く
  await select(page, 18);
  await expect(panel(page)).toBeHidden();
  await openPanel(page);
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => scrollX(page)).toBeGreaterThan(0);
  await frames(page);
  // 右端までスクロールしてから、パネルを閉じる
  await page.evaluate(() => window.__frogel!.grid!.scrollTo(1e9, 0));
  const before = await scrollX(page);
  await collapsePanel(page);
  await expect(panel(page)).toBeHidden();
  await frames(page);
  expect(await scrollX(page)).toBe(before);
  // 右へはそれ以上進まない。左へ戻すと詰まり、そのあとはふつうの右の端まで
  await page.evaluate(() => window.__frogel!.grid!.scrollTo(1e9, 0));
  expect(await scrollX(page)).toBe(before);
  await page.evaluate(() => window.__frogel!.grid!.scrollTo(0, 0));
  await page.evaluate(() => window.__frogel!.grid!.scrollTo(1e9, 0));
  expect(await scrollX(page)).toBeLessThan(before);
});

test("パネルを開いて選んだセルが右に隠れたら、見えるところまでスクロールする", async ({ page }) => {
  // 右サイドパネルは初め閉じている。表が広いまま右端の列を選んで、右端までスクロールする
  await expect(panel(page)).toBeHidden();
  await frames(page);
  await select(page, 19);
  await expect.poll(() => scrollX(page)).toBeGreaterThan(0);
  const before = await scrollX(page);
  const shown = (c: number) =>
    page.evaluate((col) => {
      const r = window.__frogel!.grid!.headerScreenRect(col);
      const canvas = document.querySelector<HTMLCanvasElement>("canvas[role=grid]")!.getBoundingClientRect();
      return r !== null && r.right <= canvas.right;
    }, c);
  expect(await shown(18)).toBe(true);
  // 右から2番目の列へ移ってパネルを開くと、表が狭くなる。その列が隠れないよう右へスクロールする
  await page.keyboard.press("ArrowLeft");
  await openPanel(page);
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => scrollX(page)).toBeGreaterThan(before);
  await expect.poll(() => shown(18)).toBe(true);
});
