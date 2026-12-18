import { expect, test } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, selection, waitForGridDrawn } from "../helpers";

// 入力していないときの Enter は、編集を始めずに下へ移る（Shift+Enter は上へ）。最後の行では空の行を1行足してそこへ移る
const W = [120, 120];
const DATA = "数量,単価\n1,100\n2,200\n3,300\n";
const editor = (page: import("@playwright/test").Page) => page.getByTestId("cell-editor");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("数.csv", DATA));
  await waitForGridDrawn(page);
});

test("Enter で下へ、Shift+Enter で上へ移る。編集は始めない（F2 で始める）", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 1, col: 0 });
  await expect(editor(page)).toHaveClass(/idle/);
  await page.keyboard.press("Shift+Enter");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 0, col: 0 });
  await page.keyboard.press("F2");
  await expect(editor(page)).not.toHaveClass(/idle/);
  await expect(editor(page)).toHaveValue("1");
  await page.keyboard.press("Escape");
});

test("今日の日付などを入れたあとの Enter も下へ移る", async ({ page }) => {
  // 新しいテーブル（型が決まっていない列）で日付を入れてから Enter
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await waitForGridDrawn(page);
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await clickCell(page, 0, 0, [120]);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Alt+Semicolon" : "Control+Semicolon");
  await expect.poll(() => cellText(page, 0, 0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 1, col: 0 });
  await expect(editor(page)).toHaveClass(/idle/);
});

test("範囲を選んでいるときは、起点のセルの下へ1つのセルとして移る", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 1, col: 0 }, focus: { row: 1, col: 0 } });
});

test("最後の行で Enter を押すと、空の行を1行足してそこへ移る（続けて押せば、そのぶん足す）。元に戻すで消せる", async ({ page }) => {
  const size = page.getByTestId("table-size");
  await clickCell(page, 2, 1, W);
  await page.keyboard.press("Enter");
  await expect(size).toHaveText("4行 × 2列");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 3, col: 1 });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(size).toHaveText("6行 × 2列");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 5, col: 1 });
  await expect(editor(page)).toHaveClass(/idle/);
  // 足した行に、上から順に入れていける
  await clickCell(page, 3, 0, W);
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 3, 0)).toBe("4");
  await expect(size).toHaveText("6行 × 2列");
  // 元に戻すで、入れた値と足した行が順に消える
  for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect(size).toHaveText("3行 × 2列");
});

test("一番下の入力用の行で Enter を押しても、空の行を足す。Shift+Enter は足さずに上へ", async ({ page }) => {
  const size = page.getByTestId("table-size");
  await clickCell(page, 3, 0, W);
  await page.keyboard.press("Shift+Enter");
  await expect(size).toHaveText("3行 × 2列");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 2, col: 0 });
  await clickCell(page, 3, 0, W);
  await page.keyboard.press("Enter");
  await expect(size).toHaveText("4行 × 2列");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 3, col: 0 });
});

test("最終列で Tab を連打すると同じ行に1列ずつ追加し、Shift+Tab は移動だけ、Enter は次の行の開始列へ", async ({ page }) => {
  const size = page.getByTestId("table-size");
  await clickCell(page, 1, 1, W);
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  });
  await expect(size).toHaveText("3行 × 5列");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 4 });
  await page.keyboard.press("Shift+Tab");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 3 });
  await page.keyboard.press("Enter");
  expect((await selection(page)).anchor).toEqual({ row: 2, col: 1 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(size).toHaveText("3行 × 4列");
});

test("最終列の入力を Tab で確定し、追加された列へ続けて入力できる", async ({ page }) => {
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("250");
  await page.keyboard.press("Tab");
  await page.keyboard.type("350");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 4列");
  await expect.poll(() => cellText(page, 1, 1)).toBe("250");
  await expect.poll(() => cellText(page, 1, 2)).toBe("350");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 3 });
});

test("入力用の空列で Tab を押すと、その位置に1列だけ追加する", async ({ page }) => {
  await clickCell(page, 1, 2, [120, 120, 120]);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 3列");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 2 });
});

test("Tab で右へ動いたあとの Enter は、次の行の始めの列へ戻る", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 1, col: 0 });
});

test("読み取り専用のテーブルでは Enter と Tab で行・列を足さない", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: "数", exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 1, col: 0 });
  await expect(page.getByTestId("notice")).not.toHaveText(/変更できません/);
  await clickCell(page, 2, 0, W);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");
});
