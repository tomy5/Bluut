import type {} from "../../../src/ui/layout/desktopUpdate";
import { expect, test } from "../fixtures";
import { COLUMN_NUMBER_Y, openApp, clickCell, importCsv, SMALL_CSV } from "../helpers";

test("デスクトップの更新を通知し、入力中と未保存のブックを保護する", async ({ page }) => {
  await page.addInitScript(() => {
    window.bluutUpdates = {
      subscribe(listener) {
        listener({ kind: "ready", version: "1.2.3" });
        return () => {};
      },
      apply: async () => window.bluutCanRestart?.() === true,
    };
  });
  await openApp(page);
  const update = page.getByTestId("desktop-update");
  await expect(update).toHaveText("再起動して更新");
  const canRestart = () => page.evaluate(() => window.bluutCanRestart?.());
  await expect.poll(canRestart).toBe(true);
  await page.keyboard.type("123");
  expect(await canRestart()).toBe(false);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  await update.click();
  await expect(update).toContainText("すべてのブックを保存");
});

test("Macの日本語配列でControl+Shift+;が文字の＋にならない場合も行と列を挿入できる", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await expect(page.getByTestId("desktop-update")).toHaveCount(0);
  await clickCell(page, 1, 1);
  for (const [key, size] of [[";", "6行 × 4列"], [":", "7行 × 4列"], [";", "7行 × 5列"], [":", "7行 × 6列"]] as const) {
    if (size === "7行 × 5列") {
      const rect = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(2)!);
      await page.mouse.click((rect.left + rect.right) / 2, rect.top + COLUMN_NUMBER_Y);
    }
    await page.evaluate((value) => {
      document.querySelector(".cell-editor")!.dispatchEvent(new KeyboardEvent("keydown", {
        key: value, code: "Semicolon", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
      }));
    }, key);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("table-size")).toHaveText(size);
    await expect(page.getByTestId("zoom-value")).toHaveText("100%");
  }
});
