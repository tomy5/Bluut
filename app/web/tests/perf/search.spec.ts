import { trackWorkers } from "./workers";
import { expect, test } from "@playwright/test";
import { importCsv, openApp, waitForGridDrawn } from "../e2e/helpers";

test("数値の検索から件数の表示まで（100万行×20列）", async ({ page }) => {
  const children = await trackWorkers(page, "searchWorker");
  await openApp(page);
  await importCsv(page, "../../site/samples/large/売上_100万行.csv");
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+f");
  const input = page.getByTestId("find-input");
  const count = page.getByTestId("find-count");
  const times: number[] = [];
  let reference: string | undefined;
  for (let i = 0; i < 6; i++) {
    await input.fill("");
    await expect(count).toHaveText("");
    const start = performance.now();
    await input.fill("9999");
    await page.waitForFunction(() => document.querySelector('[data-testid="find-count"]')?.textContent?.includes(" / "));
    if (i > 0) times.push(Math.round(performance.now() - start));
    const total = (await count.innerText()).split(" / ")[1]!;
    reference ??= total;
    expect(total).toBe(reference);
  }
  console.log("検索（入力待ちを含むms）", times, "中央値", [...times].sort((a, b) => a - b)[2], reference, "子Worker合計", children.size);
});
