import { expect, test, type Page } from "@playwright/test";
import { cellText, importCsv, openApp, waitForGridDrawn } from "../e2e/helpers";
import { recordBrowser } from "./metrics";

// このテストのページだけで送受信を計測する。10秒の編集待ちや描画時間は含めない。
test("100万行の自動復旧中に編集し、次の記録から最後の値を復元する", async ({ context, page }) => {
  await context.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: [unknown, (Transferable[] | StructuredSerializeOptions)?]) {
      const { id, type } = args[0] as { id?: number; type?: string };
      if (type === "recordRecovery" || type === "restoreRecovery" || type === "setCell") {
        const start = performance.now();
        performance.mark(type);
        this.addEventListener("message", function receive({ data }) {
          if (data.id !== id || data.kind === "progress") return;
          this.removeEventListener("message", receive);
          performance.measure(type + "-done", { start });
        });
      }
      return Reflect.apply(post, this, args);
    };
  });
  const durations = (p: Page, type: string) =>
    p.evaluate(name => performance.getEntriesByName(name + "-done").map(e => e.duration), type);
  await openApp(page);
  await importCsv(page, "../../site/samples/large/売上_100万行.csv");
  await waitForGridDrawn(page);

  async function edit(value: string) {
    await page.evaluate(() => {
      const grid = window.__bluut!.grid!;
      const cell = { row: 0, col: 8 };
      grid.select({ anchor: cell, focus: cell });
      grid.focus();
    });
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
    await expect.poll(() => cellText(page, 0, 8)).toBe(value);
  }
  await edit("222");
  await page.waitForFunction(() => performance.getEntriesByName("recordRecovery").length === 1);
  await edit("333");
  await page.waitForFunction(() => performance.getEntriesByName("recordRecovery-done").length === 2, null, { timeout: 60_000 });
  const records = await durations(page, "recordRecovery");
  const edits = await durations(page, "setCell");
  expect(edits).toHaveLength(2);
  await page.close();
  const restored = await context.newPage();
  await restored.goto("/?debug");
  await restored.getByRole("button", { name: "復旧できるブックがあります" }).click();
  await restored.getByRole("dialog", { name: "ブックの復旧" }).getByRole("button", { name: "復旧する" }).click();
  await expect.poll(() => cellText(restored, 0, 8), { timeout: 30_000 }).toBe("333");
  const restore = await durations(restored, "restoreRecovery");
  recordBrowser(restored, 1_000_000, [
    { name: "復旧の初回記録", value: records[0]!, unit: "ms" },
    { name: "復旧の差分記録", value: records[1]!, unit: "ms" },
    { name: "復旧記録中のセル更新", value: edits[1]!, unit: "ms" },
    { name: "復旧の読み込み", value: restore[0]!, unit: "ms" },
  ]);
});
