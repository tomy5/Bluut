import { recordBrowser } from "./metrics";
import { trackWorkers } from "./workers";
import { expect, test } from "@playwright/test";
import { importCsv, openApp, waitForGridDrawn } from "../e2e/helpers";

for (const rows of [100_000, 1_000_000]) test(`数値の検索から件数の表示まで（${rows / 10000}万行×20列）`, async ({ page }) => {
  const workerStats = await trackWorkers(page, "searchWorker");
  await openApp(page);
  await importCsv(page, `../../site/samples/large/売上_${rows / 10000}万行.csv`);
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+f");
  const input = page.getByTestId("find-input");
  const count = page.getByTestId("find-count");
  const times: number[] = [];
  const first: number[] = [];
  let reference: string | undefined;
  for (let i = 0; i < 6; i++) {
    await input.fill("");
    await expect(count).toHaveText("");
    // 前回の一致セルが選択されたままだと、最初の一致が届いた時刻を区別できない。
    await page.evaluate(() => {
      const origin = { row: 0, col: 0 };
      window.__bluut!.grid!.select({ anchor: origin, focus: origin });
    });
    const start = performance.now();
    await input.fill("9999");
    await page.waitForFunction(() => {
      const anchor = window.__bluut!.grid!.selection.anchor;
      return anchor.row !== 0 || anchor.col !== 0;
    });
    if (i > 0) first.push(Math.round(performance.now() - start));
    await page.waitForFunction(() => document.querySelector('[data-testid="find-count"]')?.textContent?.includes(" / "));
    if (i > 0) times.push(Math.round(performance.now() - start));
    const total = (await count.innerText()).split(" / ")[1]!;
    reference ??= total;
    expect(total).toBe(reference);
  }
  const median = [...times].sort((a, b) => a - b)[2]!;
  recordBrowser(page, rows, [
    { name: "検索・最初の選択（中央値）", value: first.sort((a, b) => a - b)[2]!, unit: "ms" },
    { name: "検索・件数表示（中央値）", value: median, unit: "ms" },
  ]);
  console.log("検索（入力待ちを含むms）", times, "中央値", median, reference, "子Worker", await workerStats());
});
