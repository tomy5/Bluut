import { recordBrowser } from "./metrics";
import { trackWorkers } from "./workers";
import { expect, test } from "@playwright/test";
import { clickCell, columnText, importCsv, openApp, waitForGridDrawn } from "../e2e/helpers";

test("金額の並べ替えから画面更新まで（100万行×20列）", async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 900 });
  const workerStats = await trackWorkers(page, "sortWorker");
  await openApp(page);
  await importCsv(page, "../../site/samples/large/売上_100万行.csv");
  await waitForGridDrawn(page);
  const amount = 9;
  await clickCell(page, 0, amount);
  const original = await page.evaluate(col => window.__bluut!.grid!.cellText(0, col), amount);
  const times: number[] = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    await page.keyboard.press("ControlOrMeta+Alt+KeyO");
    await page.waitForFunction(({ col, original }) => {
      const grid = window.__bluut!.grid!;
      const value = grid.cellText(0, col);
      return grid.sortState(col) === "asc" && !!value && value !== original;
    }, { col: amount, original }, { timeout: 8000 });
    await waitForGridDrawn(page);
    if (i > 0) times.push(Math.round(performance.now() - start));
    const first = (await columnText(page, amount, 10)).map((s) => Number(s?.replaceAll(",", "")));
    expect(first).toEqual([...first].sort((a, b) => a - b));
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(({ col, original }) => window.__bluut!.grid!.cellText(0, col) === original,
      { col: amount, original }, { timeout: 8000 });
    await waitForGridDrawn(page);
  }
  const median = [...times].sort((a, b) => a - b)[2]!;
  recordBrowser(page, 1_000_000, [{ name: "金額の昇順（中央値）", value: median, unit: "ms" }]);
  console.log("金額の昇順（ms）", times, "中央値", median, "子Worker", await workerStats());
});
