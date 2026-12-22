import { expect, test } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, startFormulaColumn, waitForGridDrawn } from "../helpers";

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("選択.csv", "支店,金額,数量\n東京,12,3\n大阪,0,0\n名古屋,,2\n京都,4,1\n"));
  await waitForGridDrawn(page);
});

test("選択内の空欄を除きゼロを含める。単一セルに戻すと消え、別の範囲で再計算する", async ({ page }) => {
  const summary = page.getByTestId("selection-summary");
  await clickCell(page, 0, 1);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(summary).toContainText(/合計\s*[:：]?\s*12\b/);
  await expect(summary).toContainText(/平均\s*[:：]?\s*6\b/);
  await expect(summary).toContainText(/件数\s*[:：]?\s*2\b/);

  await clickCell(page, 3, 1);
  await expect(summary).toBeHidden();
  await page.keyboard.press("Shift+ArrowUp");
  await expect(summary).toContainText(/合計\s*[:：]?\s*4\b/);
  await expect(summary).toContainText(/平均\s*[:：]?\s*4\b/);
  await expect(summary).toContainText(/件数\s*[:：]?\s*1\b/);
});

test("複数列では最初の数値列を表示し、集計列を切り替えても選択範囲を保つ", async ({ page }) => {
  const summary = page.getByTestId("selection-summary");
  await clickCell(page, 0, 0);
  for (const key of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowDown"]) {
    await page.keyboard.press("Shift+" + key);
  }
  const column = summary.getByRole("combobox");
  await expect(column.locator("option:checked")).toHaveText("金額");
  await expect(summary).toContainText(/合計\s*[:：]?\s*16\b/);
  await column.selectOption({ label: "数量" });
  await expect(summary).toContainText(/合計\s*[:：]?\s*6\b/);
  await expect(summary).toContainText(/平均\s*[:：]?\s*1\.5\b/);
  await column.selectOption({ label: "支店" });
  await expect(summary).toContainText(/件数\s*[:：]?\s*4\b/);
  await expect(summary).not.toContainText(/合計|平均/);
  await expect(page.getByTestId("selection-size")).toHaveText("選択：4行 × 3列");
});

test("絞り込み後の選択では非表示の行と範囲外の行を集計しない", async ({ page }) => {
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /大阪/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect.poll(() => cellText(page, 1, 0)).toBe("名古屋");
  await clickCell(page, 0, 2);
  await page.keyboard.press("Shift+ArrowDown");
  const summary = page.getByTestId("selection-summary");
  await expect(summary).toContainText(/合計\s*[:：]?\s*5\b/);
  await expect(summary).toContainText(/平均\s*[:：]?\s*2\.5\b/);
});

test("計算できない行を件数と平均の分母から除く", async ({ page }) => {
  await clickCell(page, 0, 2);
  await startFormulaColumn(page);
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("12 / [数量]");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("4");
  await clickCell(page, 0, 3);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  const summary = page.getByTestId("selection-summary");
  await expect(summary).toContainText(/件数\s*[:：]?\s*2\b/);
  await expect(summary).toContainText("1行は計算できないため除いています");
  await expect(summary).toContainText(/合計\s*[:：]?\s*10\b/);
  await expect(summary).toContainText(/平均\s*[:：]?\s*5\b/);
});
