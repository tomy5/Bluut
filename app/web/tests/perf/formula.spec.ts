import { recordBrowser } from "./metrics";
import { trackWorkers } from "./workers";
import { test } from "@playwright/test";
import { clickCell, importCsv, openApp, startFormulaColumn, waitForGridDrawn } from "../e2e/helpers";
import { formulaInput } from "../e2e/formula/formulaHelpers";

for (const rows of [100_000, 1_000_000]) test(`数式の確定から再計算結果の表示まで（${rows / 10000}万行）`, async ({ page }) => {
  const workerStats = await trackWorkers(page, "formulaWorker");
  await openApp(page);
  await importCsv(page, `../../site/samples/large/売上_${rows / 10000}万行.csv`);
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  await startFormulaColumn(page);
  const input = formulaInput(page);
  const times: number[] = [];
  for (let i = 0; i < 6; i++) {
    await input.fill("ROUND(([単価] * [数量] + [税額]) * (1 - [割引率]), 0) + " + i);
    const start = performance.now();
    await input.press("ControlOrMeta+Enter");
    await page.waitForFunction(expected => window.__bluut!.grid!.cellText(0, 1)?.replaceAll(",", "") === expected,
      String(7436 + i), { timeout: 8000 });
    if (i > 0) times.push(Math.round(performance.now() - start));
  }
  const median = [...times].sort((a, b) => a - b)[2]!;
  recordBrowser(page, rows, [{ name: "数式再計算（中央値）", value: median, unit: "ms" }]);
  console.log("再計算（ms）", times, "中央値", median, "子Worker", await workerStats());
});
