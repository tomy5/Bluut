import { expect, test, type Page } from "../fixtures";
import { cellCenter, csv, importCsv, openApp, selection, waitForGridDrawn } from "../helpers";

test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

test.beforeEach(async ({ page }) => {
  await openApp(page);
  const rows = Array.from({ length: 100 }, (_, i) => Array.from({ length: 20 }, (_, j) => i * 20 + j).join(","));
  await importCsv(page, csv("表.csv", rows.join("\n")));
  await waitForGridDrawn(page);
});

async function drag(page: Page, dx: number, dy: number, hold = false) {
  const client = await page.context().newCDPSession(page);
  const { x, y } = await cellCenter(page, 8, 4);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  if (hold) await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 8, col: 4 });
  await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}

test("タップで選択し、縦横にスワイプしても選択は変わらない", async ({ page }) => {
  const { x, y } = await cellCenter(page, 1, 2);
  await page.touchscreen.tap(x, y);
  const cell = { row: 1, col: 2 };
  await expect.poll(() => selection(page)).toEqual({ anchor: cell, focus: cell });
  const scroll = () => page.evaluate(() => window.__bluut!.grid!.scrollPosition);
  await drag(page, 0, -120);
  await expect.poll(async () => (await scroll()).y).toBeGreaterThan(0);
  await drag(page, -160, 0);
  await expect.poll(async () => (await scroll()).x).toBeGreaterThan(0);
  expect(await selection(page)).toEqual({ anchor: cell, focus: cell });
});

test("長押し後に指を動かすと範囲を選択する", async ({ page }) => {
  await drag(page, 0, -84, true);
  expect(await selection(page)).toEqual({ anchor: { row: 8, col: 4 }, focus: { row: 5, col: 4 } });
});
