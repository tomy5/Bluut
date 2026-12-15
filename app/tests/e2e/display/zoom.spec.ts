import { expect, test } from "../fixtures";
import { SMALL_CSV, cellText, importCsv, openApp, selection, waitForGridDrawn } from "../helpers";

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
});

// 100%での位置から拡大・縮小後のクリック位置を求める
function scaledCenter(cell: { x: number; y: number; width: number; height: number }, zoom: number) {
  return { x: (cell.x + cell.width / 2) * zoom, y: (cell.y + cell.height / 2) * zoom };
}

test("右下のボタンとつまみで拡大・縮小し、倍率を押すと100%に戻る", async ({ page }) => {
  const normal = await page.evaluate(() => window.__frogel!.grid!.cellBox(1, 1)!);
  const value = page.getByTestId("zoom-value");
  await expect(value).toHaveText("100%");
  await page.getByRole("button", { name: "拡大" }).click();
  await page.getByRole("button", { name: "拡大" }).click();
  await expect(value).toHaveText("120%");
  await page.getByRole("button", { name: "縮小" }).click();
  await expect(value).toHaveText("110%");

  await page.getByRole("slider", { name: "表示倍率" }).fill("200");
  await expect(value).toHaveText("200%");
  await expect(page.getByRole("button", { name: "拡大" })).toBeDisabled();

  // 拡大していても、押したところのセルを選べる
  await page.getByRole("grid", { name: "表" }).click({ position: scaledCenter(normal, 2) });
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 1 });

  // 入力欄も同じ倍率で、セルの上に出る
  await page.keyboard.type("福岡");
  const editor = page.getByTestId("cell-editor");
  const box = (await editor.boundingBox())!;
  expect(box.width).toBeCloseTo(normal.width * 2, -1);
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("福岡");

  await page.getByRole("group", { name: "表示倍率" }).getByRole("button", { name: "表示倍率を100%に戻す" }).click();
  await expect(value).toHaveText("100%");
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  await expect(value).toHaveText("50%");
  await value.click();
  await expect(value).toHaveText("100%");
});

test("Ctrl+ホイールで拡大・縮小する", async ({ page }) => {
  const normal = await page.evaluate(() => window.__frogel!.grid!.cellBox(3, 2)!);
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 100);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(page.getByTestId("zoom-value")).not.toHaveText("100%");
  const percent = Number((await page.getByTestId("zoom-value").textContent())!.replace("%", ""));
  expect(percent).toBeGreaterThan(100);
  // 縮小した状態でも、押したところのセルを選べる
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  await page.getByRole("grid", { name: "表" }).click({ position: scaledCenter(normal, 0.5) });
  expect((await selection(page)).anchor).toEqual({ row: 3, col: 2 });
});
