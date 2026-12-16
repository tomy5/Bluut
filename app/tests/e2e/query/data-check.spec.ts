import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../helpers";

// 健康診断（ディスカッション #81）：列ごとに数を数えて並べ、0 でない数を押すと、その列をその条件で絞り込む。
// 見えている行だけを数える。すでに絞り込んでいる列の数は押せず、理由を出す
const DATA = 'コード,支店,金額\nA,東京,100\nA,大阪,\n"B ",東京,300\nB,東京,300\nC,大阪,200\n';

const dialog = (page: Page) => page.getByRole("dialog", { name: "健康診断：コード" });
const size = (page: Page) => page.getByTestId("table-size");
/** 窓の表の、列の名前の行のセルの文字（列・空・先頭や末尾の空白・重複する値・数式エラー） */
const rowOf = (page: Page, name: string) => dialog(page).getByTestId("data-check-table").locator("tbody tr").filter({ hasText: name });
const cellsOf = async (page: Page, name: string) => (await rowOf(page, name).locator("th, td").allInnerTexts()).map((s) => s.trim());

async function openCheck(page: Page) {
  await (await ribbonButton(page, "健康診断")).click();
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("コード.csv", DATA));
  await waitForGridDrawn(page);
});

test("列ごとの数を並べ、対象でない欄は －。数を押すと窓を閉じて、その列をその条件で絞り込む", async ({ page }) => {
  await expect(size(page)).toHaveText("5行 × 3列");
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("5 行を調べました。");
  await expect(dialog(page).getByRole("columnheader")).toHaveText(["列", "空", "不可視文字", "重複する値", "数式エラー"]);
  expect(await cellsOf(page, "コード")).toEqual(["コード", "0", "1", "2", "－"]);
  // 支店は値が2つだけなので、読み込むときに選択肢の列になる
  expect(await cellsOf(page, "支店")).toEqual(["支店", "0", "－", "5", "－"]);
  expect(await cellsOf(page, "金額")).toEqual(["金額", "1", "－", "2", "－"]);
  // 0 は押せない。0 でない数はボタン
  await expect(rowOf(page, "コード").getByRole("button")).toHaveCount(2);

  // コードの「重複する値」の 2 を押すと、A の2行に絞り込む
  await rowOf(page, "コード").getByRole("button", { name: /重複する値/ }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("2 / 5行を表示");
});

test("不可視文字の件数を押すと、末尾の空白を保持したまま該当行だけを表示する", async ({ page }) => {
  await openCheck(page);
  const hint = "TRIM関数で文字列の両端から削除される空白・タブ・改行などを検出します。";
  const heading = dialog(page).getByRole("columnheader", { name: "不可視文字" });
  await heading.hover();
  await expect(heading).toHaveAttribute("title", hint);
  const edgeSpace = rowOf(page, "コード").getByRole("button", { name: /不可視文字/ });
  await expect(edgeSpace).toHaveText("1");
  await expect(edgeSpace).toHaveAttribute("title", hint);
  await edgeSpace.click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellText(page, 0, 0)).toBe("B ");
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(page.getByTestId("filter-kind").locator("option:checked")).toHaveText("不可視文字");
  await expect(page.getByTestId("filter-kind")).toHaveAttribute("title", hint);
});

test("空の件数を押すと、空のセルがある行に絞り込む。絞り込み中に開くと見えている行だけを数え、その列の数は押せない", async ({ page }) => {
  await openCheck(page);
  await rowOf(page, "金額").getByRole("button", { name: /空/ }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("1 / 5行を表示");

  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("絞り込み中なので、見えている 1 行だけを調べました。");
  expect(await cellsOf(page, "金額")).toEqual(["金額", "1", "－", "0", "－"]);
  await rowOf(page, "金額").getByRole("button", { name: /空/ }).click();
  await expect(dialog(page).getByTestId("data-check-reason")).toHaveText("「金額」は絞り込み中です。この列の条件を消してから押してください");
  await expect(dialog(page)).toBeVisible();
  await expect(size(page)).toContainText("1 / 5行を表示");
});

test("「重複する値」は、ほかの列の絞り込みを通った行の中で比べ、窓の数と行の数が合う", async ({ page }) => {
  // 金額の「重複する値」で 300 の2行に絞ってから、ほかの列を数える
  await openCheck(page);
  await rowOf(page, "金額").getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("絞り込み中なので、見えている 2 行だけを調べました。");
  // 見えているのは "B " と B の2行。前後の空白を区別するので、同じ値ではない
  expect(await cellsOf(page, "コード")).toEqual(["コード", "0", "1", "0", "－"]);
  expect(await cellsOf(page, "支店")).toEqual(["支店", "0", "－", "2", "－"]);
  await rowOf(page, "支店").getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
});

test("読み取り専用のテーブルでも使え、窓を閉じても表は変わらない", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /コード/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("5 行を調べました。");
  await dialog(page).getByRole("button", { name: "閉じる" }).last().click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toHaveText("5行 × 3列");
});

test("「操作を探す」からも開ける", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("重複");
  await expect(page.getByRole("option", { name: /健康診断/ })).toBeVisible();
  await page.getByRole("option", { name: /健康診断/ }).click();
  await expect(dialog(page)).toBeVisible();
});
