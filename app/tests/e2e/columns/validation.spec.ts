import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "../helpers";

async function openRule(page: Page) {
  const rect = await page.evaluate(() => window.__frogel!.grid!.headerScreenRect(1)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  await page.getByRole("menuitem", { name: "入力規則…" }).click();
  const dialog = page.getByRole("dialog", { name: "入力規則" });
  await expect(dialog).toContainText("コード");
  return dialog;
}

test("列の右クリックから正規表現を設定し、入力の制限を編集・解除できる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("在庫.csv", "品名,コード\n鉛筆,旧番号\n消しゴム,A20\n"));
  await waitForGridDrawn(page);

  const dialog = await openRule(page);
  const pattern = dialog.getByRole("textbox", { name: "正規表現" });
  const apply = dialog.getByRole("button", { name: "適用" });
  await pattern.fill("[");
  await apply.click();
  await expect(dialog.getByRole("alert")).toContainText("無効な正規表現");
  await pattern.fill("A[0-9]{2}");
  await apply.click();
  await expect(dialog).toBeHidden();
  await clickCell(page, 0, 1);
  await page.keyboard.type("B12");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("「コード」の入力規則に合いません");
  await page.keyboard.press("Escape");
  expect(await cellText(page, 0, 1)).toBe("旧番号");

  await openRule(page);
  await expect(pattern).toHaveValue("A[0-9]{2}");
  await pattern.fill("B[0-9]{2}");
  await apply.click();
  await expect(dialog).toBeHidden();
  await clickCell(page, 0, 1);
  await page.keyboard.type("B12");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("B12");

  await openRule(page);
  await dialog.getByRole("button", { name: "規則を解除" }).click();
  await expect(dialog).toBeHidden();
  await clickCell(page, 0, 1);
  await page.keyboard.type("XYZ");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("XYZ");
});

async function applyWithViolation(page: Page) {
  await openApp(page);
  await importCsv(page, csv("在庫.csv", "品名,コード\n鉛筆,旧番号\n消しゴム,A20\n"));
  await waitForGridDrawn(page);
  const dialog = await openRule(page);
  const input = dialog.getByRole("textbox", { name: "正規表現" });
  await input.fill("B[0-9]{2}");
  await expect(dialog).toContainText("入力規則違反が2件あります。");
  await input.fill("A[0-9]{2}");
  await expect(dialog).toContainText("入力規則違反が1件あります。");
  await dialog.getByRole("button", { name: "適用" }).click();
  await expect(dialog).toBeHidden();
}

test("設定前に件数が更新され、設定後に違反したセルだけを赤く示し、健康診断から絞り込める", async ({ page }) => {
  await applyWithViolation(page);
  await clickCell(page, 0, 0);
  await expect.poll(() => page.getByRole("grid").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    return [0, 1].map((row) => {
      const cell = window.__frogel!.grid!.cellBox(row, 1)!;
      const x = Math.floor((cell.x + 4) * canvas.width / rect.width);
      const y = Math.floor((cell.y + 4) * canvas.height / rect.height);
      const rgb = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
      return rgb[0]! > rgb[1]! && rgb[0]! > rgb[2]!;
    });
  })).toEqual([true, false]);
  const indicator = page.getByTestId("data-check-indicator");
  await expect(indicator).toHaveAttribute("data-state", "error");
  await indicator.click();
  const table = page.getByTestId("data-check-table");
  await expect(table.getByRole("columnheader", { name: "入力規則違反" })).toBeVisible();
  const violation = table.getByRole("row").filter({ hasText: "コード" }).getByRole("button", { name: /入力規則違反/ });
  await expect(violation).toHaveText("1");
  await violation.click();
  await expect(page.getByTestId("table-size")).toContainText("1 / 2行を表示");
  // 絞り込み前の描画完了フラグが残るので、更新後のキャッシュからセルを読めることを確認する。
  await expect.poll(() => cellText(page, 0, 1)).toBe("旧番号");
  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(page.getByTestId("filter-popover").getByRole("combobox").locator("option:checked")).toHaveText("入力規則違反");
});

test("違反のあるブックの保存を取り消すと未保存のまま。続行して開き直すと違反値と規則を保持する", async ({ page }) => {
  await applyWithViolation(page);
  const downloads: string[] = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  const proceed = page.getByRole("button", { name: "そのまま保存" });
  await (await ribbonButton(page, "保存")).click();
  await expect(proceed).toBeVisible();
  const warning = page.getByRole("dialog").filter({ has: proceed });
  await expect(warning).toContainText("1個のセルが入力規則に違反しています");
  await warning.getByRole("button", { name: "やめる" }).click();
  await expect(proceed).toBeHidden();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  expect(downloads).toEqual([]);
  const saving = saveBook(page);
  await proceed.click();
  const file = await saving;
  expect(downloads).toEqual([file.name]);
  await openSaved(page, file);
  // ブック名と値は開く前も同じなので、読み込み完了を待って見出しを操作する。
  await expect(page.getByTestId("notice")).toHaveText(`「${file.name}」を開きました`);
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 1)).toBe("旧番号");
  const dialog = await openRule(page);
  await expect(dialog.getByRole("textbox", { name: "正規表現" })).toHaveValue("A[0-9]{2}");
  await expect(dialog).toContainText("入力規則違反が1件あります。");
});
