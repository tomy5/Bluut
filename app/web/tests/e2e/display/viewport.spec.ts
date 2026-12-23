import { expect, test } from "../fixtures";
import { importCsv, openApp, waitForGridDrawn } from "../helpers";

for (const width of [1280, 1440]) {
  test(`幅${width}pxで右端の空列に入力しても関数の説明が切れない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    await importCsv(page, "../../site/samples/csv/01_売上_基本.csv");
    await waitForGridDrawn(page);
    await page.evaluate(() => {
      const cell = { row: 0, col: 9 };
      window.__bluut!.grid!.select({ anchor: cell, focus: cell });
    });
    await expect(page.getByTestId("cell-editor")).toBeFocused();
    await page.keyboard.type("=SUM(");
    const hint = page.getByTestId("formula-assist").getByTestId("formula-hint");
    await expect(hint).toContainText("SUM(");
    await expect(hint).toBeInViewport({ ratio: 1 });
    expect(await hint.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}

test("幅390pxでも操作の検索ボタンと先頭セル全体が見える", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const search = page.getByRole("banner").getByRole("button", { name: /^操作を探す/ });
  await expect(search).toBeInViewport({ ratio: 1 });
  expect((await search.boundingBox())!.height).toBeLessThanOrEqual(48);
  // 初回の自動復旧の通知が届く前に判定すると、表示倍率のはみ出しを見逃す。
  const notice = page.getByTestId("notice");
  await expect(notice).toHaveAttribute("title", /自動復旧/);
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".zoom-control")).toBeInViewport({ ratio: 1 });
  const space = await page.evaluate(() => {
    const grid = window.__bluut!.grid!;
    const cell = grid.cellBox(0, 0)!;
    const box = grid.canvas.getBoundingClientRect();
    return Math.min(box.right, innerWidth) - (box.left + cell.x + cell.width);
  });
  expect(space).toBeGreaterThanOrEqual(0);
});

test("ドイツ語の集計見出しの左端が表からはみ出さない", async ({ page }) => {
  // Canvas の描画時のフォントと揃え方で、実際の文字の左端を測る。
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (text === "Gesamt") {
        const metrics = this.measureText(text);
        const scale = Math.min(1, (maxWidth ?? Infinity) / metrics.width);
        this.canvas.dataset.labelLeft = String(x - metrics.actualBoundingBoxLeft * scale);
      }
      draw.call(this, text, x, y, maxWidth);
    };
  });
  await page.goto("/?debug&lang=de");
  await waitForGridDrawn(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const grid = page.getByRole("grid");
  await expect(grid).toHaveAttribute("data-label-left", /.+/);
  expect(Number(await grid.getAttribute("data-label-left"))).toBeGreaterThanOrEqual(0);
});
