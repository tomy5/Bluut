// ハンドブックと紹介ページ（../docs/）に載せる画面の写真を撮る。画面を変えたら npm run docs:screenshots で撮り直す。
// 写真は ../docs/images/ に置く。どちらかのページで使う場面だけを撮る。
import { expect, test, type Page } from "@playwright/test";
import { chooseFileToOpen, openApp, ribbonButton, waitForGridDrawn } from "../e2e/helpers";

const OUT = "../docs/images";

async function open(page: Page, sample: string) {
  await openApp(page);
  await chooseFileToOpen(page, `../samples/csv/${sample}`);
  await expect(page.getByTestId("book-name")).toHaveText(sample.replace(/\.csv$/, ""));
  await waitForGridDrawn(page);
}

/** 表（グリッド）の左上の範囲だけを撮る */
async function shootGrid(page: Page, path: string, width: number, height: number) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.screenshot({ path, clip: { x: box.x, y: box.y, width, height } });
}

test("画面の全体", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await page.screenshot({ path: `${OUT}/overview.png` });
});

test("グループ化", async ({ page }) => {
  await open(page, "13_グループ化.csv");
  // 選んだセルは隠さないので、金額の列を選んでおく
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const clickCell = (row: number, col: number) => page.mouse.click(box.x + 48 + col * 120 + 60, box.y + 48 + row * 28 + 14);
  await clickCell(0, 5);
  // 支店と担当者の2列を選んで、まとめてオンにする
  await clickCell(0, 0);
  await page.keyboard.down("Shift");
  await clickCell(0, 1);
  await page.keyboard.up("Shift");
  await (await ribbonButton(page, "グループ化")).click();
  await expect(await ribbonButton(page, "グループ化")).toHaveAttribute("aria-pressed", "true");
  await clickCell(0, 5);
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.selection.anchor)).toEqual({ row: 0, col: 5 });
  await expect.poll(() => page.evaluate(() => [window.__frogel!.grid!.isRepeatHidden(1, 0), window.__frogel!.grid!.isRepeatHidden(1, 1)])).toEqual([true, true]);
  await page.mouse.move(0, 0);
  await shootGrid(page, `${OUT}/hide-repeats-on.png`, 48 + 120 * 3 + 2, 48 + 28 * 12);
});

test("縞模様", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await (await ribbonButton(page, "行の縞")).click();
  await expect(await ribbonButton(page, "行の縞")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(0, 0);
  await shootGrid(page, `${OUT}/stripes.png`, 48 + 120 * 5 + 2, 48 + 28 * 10);
});

test("暗い画面", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "01_売上_基本.csv");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset["theme"])).toBe("dark");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/dark.png` });
});

test("全文のパネル", async ({ page }) => {
  await open(page, "02_引用符と改行.csv");
  // 改行を含む2行目の住所を選び、「表示」タブの「全文」で右パネルを開く
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 1, col: 1 }, focus: { row: 1, col: 1 } }));
  await (await ribbonButton(page, "全文")).click();
  await expect(page.getByTestId("text-panel-input")).toHaveValue(/梅田ビル/);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/text-panel.png` });
});
