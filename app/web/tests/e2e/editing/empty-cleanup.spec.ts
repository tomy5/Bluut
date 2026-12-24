import { expect, test, type Page } from "../fixtures";
import { SMALL_CSV, activeTable, importCsv, openApp, openFileSettings, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "../helpers";

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

const status = (page: Page) => page.getByTestId("save-status");
const tableList = (page: Page) => page.getByRole("navigation", { name: "テーブル" }).getByRole("button");

test("値が何もないブックは保存もダウンロードもできない。⌘S では理由を出す", async ({ page }) => {
  const save = await ribbonButton(page, "保存");
  await expect(save).toBeDisabled();
  await save.click({ force: true });
  const warning = page.locator("header").getByRole("alert");
  await expect(warning).toHaveText("保存できません");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(warning).toHaveCSS("animation-name", "save-blocked");
  await expect(warning).toBeHidden({ timeout: 6000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(save).toHaveAttribute("aria-description", "保存できません");
  await expect(await ribbonButton(page, "ダウンロード")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(warning).toHaveText("保存できません");
  await expect(warning).toHaveCSS("animation-name", "none");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("空の行・テーブルを足すだけなら「保存していない変更」にしない", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(status(page)).toBeEmpty();
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(status(page)).toBeEmpty();
});

test("保存すると、画面とファイルから空行を除く。空のテーブルは画面に残す", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(tableList(page)).toHaveText([/sales-small/, /テーブル1/]);

  // 聞かずに保存する。空のテーブルは画面の一覧に残す
  const saved = await saveBook(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(tableList(page)).toHaveText([/sales-small/, /テーブル1/]);

  await tableList(page).first().click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // 開き直すと、空のものは入っていない
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect(tableList(page)).toHaveText([/sales-small/]);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
});

test("設定で空行を残すと、空行の追加も保存対象になり、再起動後も設定と行数が保たれる", async ({ page }) => {
  const toggle = page.getByRole("checkbox", { name: "空行を保存する" });
  await openFileSettings(page, "保存");
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.keyboard.press("Escape");
  await importCsv(page, SMALL_CSV);
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  const saved = await saveBook(page);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await page.reload();
  await waitForGridDrawn(page);
  await openFileSettings(page, "保存");
  await expect(toggle).toBeChecked();
  await page.keyboard.press("Escape");
  await openSaved(page, saved);
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await openFileSettings(page, "保存");
  await toggle.uncheck();
  await page.keyboard.press("Escape");
  await saveBook(page);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
});
