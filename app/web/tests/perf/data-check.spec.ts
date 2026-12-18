import { recordBrowser } from "./metrics";
import { trackWorkers } from "./workers";
import { expect, test } from "@playwright/test";
import { clickCell, importCsv, openApp, waitForGridDrawn } from "../e2e/helpers";

test("健康診断の起動から支店列の件数表示まで（100万行×20列）", async ({ page }) => {
  const workerStats = await trackWorkers(page, "duplicateWorker");
  await openApp(page);
  console.log("論理CPU数", await page.evaluate(() => navigator.hardwareConcurrency));
  await importCsv(page, "../../site/samples/large/売上_100万行.csv");
  await waitForGridDrawn(page);
  await clickCell(page, 0, 2);
  const results = page.getByTestId("data-check-menu");
  // 初回の計測はウォームアップとし、集計には含めない。
  const times: number[] = [];
  for (let i = 0; i < 6; i++) {
    // Playwright の要素待ちはポーリング間隔が長いため、結果の描画フレームで測る。
    const elapsed = await page.getByRole("grid").evaluate((element) => new Promise<number>((resolve) => {
      const mac = /Mac|iPhone|iPad/.test(navigator.platform);
      const start = performance.now();
      element.dispatchEvent(new KeyboardEvent("keydown", {
        key: "H", code: "KeyH", ctrlKey: !mac, metaKey: mac, shiftKey: true, altKey: true, bubbles: true, cancelable: true,
      }));
      const frame = () => {
        if (document.querySelector('[data-testid="data-check-menu"] button')) resolve(performance.now() - start);
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }));
    if (i > 0) times.push(Math.round(elapsed));
    await expect(results).toHaveAccessibleName("健康診断：支店");
    await expect(results.getByRole("button", { name: /重複する値/ })).toHaveText(/重複する値\s*1,000,000/);
    await page.keyboard.press("Escape");
    await results.waitFor({ state: "hidden" });
  }
  const median = [...times].sort((a, b) => a - b)[2]!;
  recordBrowser(page, 1_000_000, [{ name: "健康診断（中央値）", value: median, unit: "ms" }]);
  console.log("健康診断（ms）", times, "中央値", median);
  console.log("子Worker", await workerStats());
});
