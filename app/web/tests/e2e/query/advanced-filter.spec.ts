import { test, expect, type Page } from "../fixtures";
import { openApp, importCsv, csv, clickCell, columnText, headerButton, ribbonButton, saveBook, openSaved } from "../helpers";

async function sales(page: Page) {
  await openApp(page);
  await importCsv(page, csv("売上.csv", "支店,金額\n東京,1200\n大阪,300\n東京,800\n名古屋,500\n東京,200\n"));
  await clickCell(page, 0, 0);
}

async function menu(page: Page, name: string) {
  await (await ribbonButton(page, "保存した条件")).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test("通常条件と詳細条件を組み合わせて保存し、開き直した後に再利用・改名・削除・取り消し", async ({ page }) => {
  await sales(page);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-kind").selectOption("regex");
  await page.getByTestId("filter-text").fill("^(東京|大阪)$");
  await page.getByTestId("filter-apply").click();
  const size = page.getByTestId("table-size");
  await expect(size).toContainText("4 / 5");
  await (await ribbonButton(page, "詳細フィルター")).click();
  const d = page.getByRole("dialog", { name: "詳細フィルター" });
  const add = (name: string) => d.getByRole("button", { name, exact: true }).first().click();
  const row = (index: number) => d.locator(".advanced-row").nth(index);
  await add("条件を追加");
  await row(0).locator("input").fill("東");
  await add("条件を追加");
  await row(1).locator("input").fill("800");
  const apply = d.getByRole("button", { name: "適用" });
  await expect(d.locator(".advanced-preview strong")).toHaveText("2");
  const before = await apply.boundingBox();
  await add("グループを追加");
  await row(2).locator("select").first().selectOption({ label: "金額" });
  await row(2).locator("select").nth(1).selectOption("lt");
  await row(2).locator("input").fill("600");
  await expect(d.locator(".advanced-preview strong")).toHaveText("4");
  expect(await apply.boundingBox()).toEqual(before);
  await expect(size).toContainText("4 / 5");
  await row(2).locator("input").fill("250");
  await expect(d.locator(".advanced-preview strong")).toHaveText("3");
  await add("条件を保存");
  await page.keyboard.press("Escape");
  await expect(row(2).locator("input")).toHaveValue("250");
  await add("条件を保存");
  const save = page.getByRole("dialog", { name: "条件を保存" });
  await save.getByRole("textbox").fill("確認対象");
  await save.getByRole("button", { name: "保存", exact: true }).click();
  await apply.click();
  await expect(size).toContainText("確認対象");
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["1200", "800", "200"]);
  expect(await page.evaluate(() => window.__bluut!.grid!.filterButtonState(1))).toBe("on");
  const book = await saveBook(page);
  await openApp(page);
  await openSaved(page, book);
  await expect(size).toHaveText("5行 × 2列");
  await menu(page, "確認対象");
  await expect(size).toContainText("3 / 5");
  await menu(page, "条件を管理");
  const manage = page.getByRole("dialog", { name: "条件を管理" });
  await manage.getByRole("textbox").fill("東京のみ");
  await manage.getByRole("button", { name: "適用" }).click();
  await expect(size).toContainText("東京のみ");
  await menu(page, "条件を管理");
  await manage.getByRole("button", { name: "削除" }).click();
  await manage.getByRole("button", { name: "適用" }).click();
  await expect(size).not.toContainText("東京のみ");
  await headerButton(page, "元に戻す").click();
  await expect(size).toContainText("東京のみ");
});

test("詳細の同一列の範囲を変更、解除しても列フィルターは維持する", async ({ page }) => {
  await sales(page);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-kind").selectOption("startsWith");
  await page.getByTestId("filter-text").fill("東");
  await page.getByTestId("filter-apply").click();
  await page.locator(".filter-summary").click();
  const d = page.getByRole("dialog");
  for (const [kind, value] of [["gt", "200"], ["lt", "1200"]] as const) {
    await d.getByRole("button", { name: "条件を追加" }).click();
    const row = d.locator(".advanced-row").last();
    await row.locator("select").first().selectOption({ label: "金額" });
    await row.locator("select").nth(1).selectOption(kind);
    await row.locator("input").fill(value);
  }
  await expect(d.locator(".advanced-preview strong")).toHaveText("1");
  await d.getByRole("button", { name: "適用" }).click();
  await expect.poll(() => columnText(page, 1, 1)).toEqual(["800"]);
  await page.locator(".filter-summary").click();
  await d.getByRole("button", { name: "すべて外す" }).click();
  await d.getByRole("button", { name: "適用" }).click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5");
});

test("同名で保存すると条件が更新され、変更後の値で再適用できる", async ({ page }) => {
  await sales(page);
  const size = page.getByTestId("table-size");
  for (const [value, count, button] of [["500", 2, "保存"], ["900", 1, "上書き保存"]] as const) {
    await clickCell(page, 0, 1);
    await page.keyboard.press("ControlOrMeta+Shift+KeyL");
    await page.getByTestId("filter-kind").selectOption("gt");
    await page.getByTestId("filter-number").fill(value);
    await page.getByTestId("filter-apply").click();
    await expect(size).toContainText(count + " / 5");
    await menu(page, "現在の条件を保存");
    const dialog = page.getByRole("dialog", { name: "条件を保存" });
    await dialog.getByRole("textbox").fill("高額");
    await dialog.getByRole("button", { name: button, exact: true }).click();
    await expect(size).toContainText("高額");
  }
  await page.getByTestId("filter-clear-all").click();
  await expect(size).toHaveText("5行 × 2列");
  await menu(page, "高額");
  await expect(size).toContainText("1 / 5");
  await expect.poll(() => columnText(page, 1, 1)).toEqual(["1200"]);
});

test("選択肢の改名を表示中の条件と保存した条件に反映する", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("支店.csv", "支店\n" + "東京\n大阪\n".repeat(6)));
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /東京/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  const size = page.getByTestId("table-size");
  await expect(size).toContainText("6 / 12");
  await menu(page, "現在の条件を保存");
  const dialog = page.getByRole("dialog", { name: "条件を保存" });
  await dialog.getByRole("textbox").fill("関西");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "右サイドパネルを開く" }).click();
  const option = page.getByRole("textbox", { name: "選択肢の名前" }).nth(1);
  await expect(option).toHaveValue("大阪");
  await option.fill("大阪店");
  await option.press("Enter");
  await expect.poll(() => columnText(page, 0, 6)).toEqual(Array(6).fill("大阪店"));
  await expect(size).toContainText("関西");
  await page.getByTestId("filter-clear-all").click();
  await menu(page, "関西");
  await expect(size).toContainText("6 / 12");
  await expect.poll(() => columnText(page, 0, 6)).toEqual(Array(6).fill("大阪店"));
});
