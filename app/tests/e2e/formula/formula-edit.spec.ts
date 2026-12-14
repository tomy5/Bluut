import { expect, test } from "../fixtures";
import { cellText, startFormulaColumn } from "../helpers";
import { grid, formulaInput, editor, openSales, cellPoint } from "./helpers";

// 計算列の数式は、セルの上（ダブルクリック・F2・「=」から打つ）でも直せる。
// 列の設定の数式の欄は、Enter で改行（字下げを引き継ぐ）、Tab・Shift+Tab で字下げ、⌘Enter で確定

test.beforeEach(async ({ page }) => {
  await openSales(page);
  await grid(page).press("ArrowRight");
  await grid(page).press("ArrowRight");
  await startFormulaColumn(page);
  await formulaInput(page).fill("[単価] * [数量]");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
});

test("計算列のセルをダブルクリックすると数式が出て、直して Enter で列全体の式が変わる。元に戻せる", async ({ page }) => {
  const p = await cellPoint(page, 1, 3);
  await page.mouse.dblclick(p.x, p.y);
  await expect(editor(page)).toHaveValue("=[単価] * [数量]");
  await expect(page.getByTestId("formula-assist")).toContainText("この列のすべての行に同じ式がかかります");
  await page.keyboard.type(" + 1");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("301");
  expect(await cellText(page, 1, 3)).toBe("1");
  await expect(formulaInput(page)).toHaveValue("[単価] * [数量] + 1");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
});

test("F2 でも直せる。「=」から打つと新しい式に置き換わり、ほかの文字は理由を出して止める", async ({ page }) => {
  const p = await cellPoint(page, 0, 3);
  await page.mouse.click(p.x, p.y);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("F2");
  await expect(editor(page)).toHaveValue("=[単価] * [数量]");
  await page.keyboard.press("Escape");
  await page.keyboard.type("5");
  await expect(page.getByText("数式を直すときは、セルをダブルクリックするか「=」から打ってください")).toBeVisible();
  await expect(editor(page)).toHaveValue("");
  await page.keyboard.type("=[数量] * 10");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("30");
});

test("数式の欄：Enter で改行して字下げを引き継ぎ、Tab・Shift+Tab で字下げする。⌘Enter で確定し、セルで直すときも複数行のまま", async ({ page }) => {
  const input = formulaInput(page);
  await input.click();
  await input.press("ControlOrMeta+a");
  const before = (await input.boundingBox())!.height;
  await page.keyboard.type("IF([数量] > 0,");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("[単価],");
  await page.keyboard.press("Enter");
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type(")");
  await expect(input).toHaveValue("IF([数量] > 0,\n    [単価],\n    0\n)");
  // 4行になったので欄が伸びる
  expect((await input.boundingBox())!.height).toBeGreaterThan(before);
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("100");
  expect(await cellText(page, 1, 3)).toBe("0");

  // セルで直すときは、全文のパネルに移らず、セルの入力欄に複数行のまま出す
  const p = await cellPoint(page, 0, 3);
  await page.mouse.dblclick(p.x, p.y);
  await expect(editor(page)).toHaveValue("=IF([数量] > 0,\n    [単価],\n    0\n)");
  await expect(page.getByRole("complementary", { name: "全文" })).toHaveCount(0);
});
