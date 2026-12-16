import { trackWorkers } from "./workers";
import { expect, test } from "@playwright/test";
import { importCsv, openApp, waitForGridDrawn } from "../e2e/helpers";

test("健康診断の起動から全列の表示まで（100万行×20列）", async ({ page }) => {
  const children = await trackWorkers(page, "duplicateWorker");
  await openApp(page);
  console.log("論理CPU数", await page.evaluate(() => navigator.hardwareConcurrency));
  await importCsv(page, "../site/samples/large/売上_100万行.csv");
  await waitForGridDrawn(page);
  const results = page.getByTestId("data-check-table");
  const button = page.getByTestId("data-check-indicator");
  // 初回の自動検査を待ち、詳細を開いてから表示されるまでを測る。
  await expect(button).toHaveAttribute("data-state", /^(normal|warning|error)$/);
  const times: number[] = [];
  let reference: string[] | undefined;
  for (let i = 0; i < 6; i++) {
    // Playwright の要素待ちはポーリング間隔が長いため、結果の描画フレームで測る。
    const elapsed = await button.evaluate((element) => new Promise<number>((resolve) => {
      const start = performance.now();
      (element as HTMLButtonElement).click();
      const frame = () => {
        if (document.querySelector('[data-testid="data-check-table"] tbody tr')) resolve(performance.now() - start);
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }));
    if (i > 0) times.push(Math.round(elapsed));
    const rows = await results.locator("tbody tr").allInnerTexts();
    expect(rows).toHaveLength(20);
    reference ??= rows;
    expect(rows).toEqual(reference);
    await page.getByRole("dialog").getByRole("button", { name: "閉じる" }).last().click();
    await results.waitFor({ state: "hidden" });
  }
  console.log("健康診断（ms）", times, "中央値", [...times].sort((a, b) => a - b)[2]);
  console.log("起動した子Workerの合計", children.size);
});
