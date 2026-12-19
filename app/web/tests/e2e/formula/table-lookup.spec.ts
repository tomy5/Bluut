import { expect, test, type Page } from "../fixtures";
import { readFileSync } from "node:fs";
import { COLUMN_NUMBER_Y, activeTable, cellText, dropFile, openApp, ribbonButton, startFormulaColumn, waitForGridDrawn } from "../helpers";
import { grid, panel, formulaInput } from "./formulaHelpers";

// ほかのテーブルから値を引く（LOOKUP・EXISTS）。サンプルの site/samples/bluut/15_数式.bluut の「受注」は、在庫と社員名簿から引く
// 受注の列：受注番号・受注日・商品コード・数量・担当・商品名・在庫で足りるか・担当者・担当を確認

const list = (page: Page) => page.getByRole("navigation", { name: "テーブル" });

async function openTable(page: Page, name: string) {
  await list(page).getByRole("button", { name, exact: true }).click();
  await expect(activeTable(page)).toHaveText(name);
  await waitForGridDrawn(page);
}

/** 列ヘッダーを押して、列の設定を開く */
async function openColumn(page: Page, col: number) {
  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate((c) => window.__bluut!.grid!.cellBox(0, c), col))!;
  await page.mouse.click(box.x + cell.x + cell.width / 2, box.y + COLUMN_NUMBER_Y);
  await expect(panel(page)).toBeVisible();
}

async function tableMenu(page: Page, name: string, item: string) {
  await list(page).getByRole("button", { name, exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: item }).click();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  const buffer = readFileSync(new URL("../../../../../site/samples/bluut/15_数式.bluut", import.meta.url));
  await dropFile(page, { name: "15_数式.bluut", mimeType: "application/zip", buffer });
  await expect(page.getByTestId("book-name")).toHaveText("15_数式");
  await openTable(page, "受注");
});

test("ほかのテーブルから値を引き、引いた先を変えると計算し直す。見つからない行は理由を出す", async ({ page }) => {
  await expect.poll(() => cellText(page, 0, 5)).toBe("コピー用紙 A4");
  expect(await cellText(page, 3, 5)).toBe("電卓 12桁");
  expect(await cellText(page, 5, 7)).toBe("（未登録）");
  expect(await cellText(page, 0, 7)).toBe("山田 太郎");
  // 5行目の商品コード 0999 は在庫にない
  expect(await cellText(page, 4, 5)).toBe("");
  await openColumn(page, 5);
  await expect(panel(page).getByTestId("formula-error-count")).toBeVisible();

  // 在庫の商品名を変えると、受注も変わる
  await openTable(page, "在庫");
  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__bluut!.grid!.cellBox(0, 1)))!;
  await page.mouse.click(box.x + cell.x + 20, box.y + cell.y + cell.height / 2);
  await page.keyboard.type("コピー用紙 A4 再生紙");
  await page.keyboard.press("Enter");
  await openTable(page, "受注");
  await expect.poll(() => cellText(page, 0, 5)).toBe("コピー用紙 A4 再生紙");
});

test("引いているテーブルの名前を変えると数式も書き換わり、使っているあいだは削除できない", async ({ page }) => {
  await tableMenu(page, "在庫", "名前を変更");
  const input = list(page).getByRole("textbox", { name: "テーブル名の変更" });
  await input.fill("在庫 12月");
  await input.press("Enter");
  await expect(list(page).getByRole("button", { name: "在庫 12月", exact: true })).toBeVisible();
  await openColumn(page, 5);
  await expect(formulaInput(page)).toHaveValue("LOOKUP([商品コード], '在庫 12月'[商品コード], '在庫 12月'[商品名])");
  await expect.poll(() => cellText(page, 0, 5)).toBe("コピー用紙 A4");

  await tableMenu(page, "社員名簿", "テーブルを削除");
  await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("alert")).toContainText("「社員名簿」は2つの列の数式で使っているので削除できません。数式から外してから削除してください。使っている所：「受注」の「担当者」・「受注」の「担当を確認」");
  await expect(list(page).getByRole("button", { name: "社員名簿", exact: true })).toBeVisible();
});

test("数式の欄でテーブル名を打つと候補に出て、選ぶとそのテーブルの列名の候補が出る", async ({ page }) => {
  // 一番左の列を選んでいるので、計算列はそのすぐ右（2列目）に入る
  await grid(page).focus();
  await startFormulaColumn(page);
  await formulaInput(page).fill("");
  await formulaInput(page).pressSequentially("LOOKUP([担当], 社員");
  const table = page.locator(".formula-suggestion", { hasText: "社員名簿[" });
  await expect(table).toBeVisible();
  await table.click();
  await expect(formulaInput(page)).toHaveValue("LOOKUP([担当], 社員名簿[");
  await expect(page.locator(".formula-suggestion", { hasText: "[入社日]" })).toBeVisible();
  await formulaInput(page).pressSequentially("社員番号], 社員名簿[部署])");
  await expect(panel(page).locator(".fx-column", { hasText: "社員名簿[社員番号]" })).toBeVisible();
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("営業");
});

test("ヘルプの「関数一覧」に LOOKUP・EXISTS  の構文を示し、例のテーブルは出さない", async ({ page }) => {
  await (await ribbonButton(page, "関数一覧")).click();
  const dialog = page.getByRole("dialog", { name: "関数一覧" });
  await expect(dialog).not.toContainText("価格表");
  await expect(dialog).toContainText("LOOKUP(探す値, テーブル[探す列], テーブル[返す列][, 見つからないときの値])");
  await expect(dialog).toContainText("EXISTS(探す値, テーブル[探す列])");
});
