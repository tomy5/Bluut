// ハンドブックと紹介ページに載せる画面の写真を撮る。画面を変えたら npm run docs:screenshots で撮り直す。
// 写真は ../../site/images/ に置く。どちらかのページで使う場面だけを撮る。
import { expect, test, type Page } from "@playwright/test";
import { cellHidden, chooseFileToOpen, clickCell, openApp, openColumnMenu, ribbonButton, waitForGridDrawn } from "../../../tests/e2e/helpers";

const OUT = "../../site/images";

async function open(page: Page, sample: string) {
  // 撮影用のブラウザでは、初期設定で隠れている重複と空欄の点も表示する。
  await page.addInitScript(() => localStorage.setItem("bluut.healthDots", JSON.stringify({ duplicate: true, empty: true })));
  await openApp(page);
  await chooseFileToOpen(page, `../../site/samples/csv/${sample}`);
  await expect(page.getByTestId("book-name")).toHaveText(sample.replace(/\.csv$/, ""));
  await waitForGridDrawn(page);
  // 描画の確認に使うデバッグモード専用の計測値は写真に含めない。
  await page.getByTestId("load-time").evaluate(el => el.setAttribute("hidden", ""));
}

/** 重複の点だけが出る支店列で、診断の完了を待ってから撮る。 */
async function waitForMarks(page: Page, branchCol: number) {
  const grid = page.getByRole("grid");
  await expect.poll(async () => {
    const rect = await page.evaluate(col => window.__bluut!.grid!.headerScreenRect(col)!, branchCol);
    await page.mouse.move((rect.left + rect.right) / 2, rect.top + 7);
    return grid.getAttribute("title");
  }).toBe("重複する値があります");
  await page.mouse.move(0, 0);
}

/** 表（グリッド）の左上の範囲だけを撮る */
async function shootGrid(page: Page, path: string, rows: number, columns: number) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const last = (await page.evaluate(({ rows, columns }) => window.__bluut!.grid!.cellBox(rows - 1, columns - 1), { rows, columns }))!;
  const width = last.x + last.width;
  const height = last.y + last.height;
  await page.screenshot({ path, clip: { x: box.x, y: box.y, width, height } });
}

test("画面の全体", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await waitForMarks(page, 1);
  await page.screenshot({ path: `${OUT}/overview.png` });
});

test("グループ化", async ({ page }) => {
  await open(page, "13_グループ化.csv");
  await waitForMarks(page, 0);
  for (const col of [0, 1]) {
    await clickCell(page, 0, col);
    const menu = await openColumnMenu(page, col);
    await menu.getByRole("menuitem", { name: "グループ化", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect.poll(() => cellHidden(page, 1, col)).toBe(true);
  }
  // 選択したセルは隠れないため、撮影範囲外の金額列に移動する。
  await clickCell(page, 0, 5);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.selection.anchor)).toEqual({ row: 0, col: 5 });
  await expect.poll(() => page.evaluate(() => [window.__bluut!.grid!.isRepeatHidden(1, 0), window.__bluut!.grid!.isRepeatHidden(1, 1)])).toEqual([true, true]);
  await waitForMarks(page, 0);
  await shootGrid(page, `${OUT}/hide-repeats-on.png`, 12, 3);
});

test("縞模様", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await (await ribbonButton(page, "行の縞")).click();
  await expect(await ribbonButton(page, "行の縞")).toHaveAttribute("aria-pressed", "true");
  await waitForMarks(page, 1);
  await shootGrid(page, `${OUT}/stripes.png`, 10, 5);
});

test("暗い画面", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "01_売上_基本.csv");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset["theme"])).toBe("dark");
  await waitForMarks(page, 1);
  await page.screenshot({ path: `${OUT}/dark.png` });
});

test("右サイドパネルのセルの値", async ({ page }) => {
  await open(page, "02_引用符と改行.csv");
  // 改行を含む2行目の住所を選び、セルの値を広げる
  await page.evaluate(() => window.__bluut!.grid!.select({ anchor: { row: 1, col: 1 }, focus: { row: 1, col: 1 } }));
  await page.getByTestId("panel-expand").click();
  await expect(page.getByTestId("text-panel-input")).toHaveValue(/梅田ビル/);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/text-panel.png` });
});
