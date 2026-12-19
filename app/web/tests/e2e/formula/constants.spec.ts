import { writeBluut } from "../../../src/engine/io/bluut/codec";
import { makeConstant } from "../../../src/engine/store/constant";
import { expect, test, type Page } from "../fixtures";
import { COLUMN_NUMBER_Y, cellText, csv, importCsv, newBookTab, openApp, openSaved, saveBook, startFormulaColumn, waitForGridDrawn } from "../helpers";
import { grid, panel, formulaInput } from "./formulaHelpers";

// 定数：左サイドパネルの下に並べ、押すと右に「定数の設定」を開く。数式では {名前} で使う。
// 名前を変えると使っている数式も書き換わり、値を変えると計算し直す。使っている定数は削除できない
const DATA = "商品,単価\nりんご,100\nみかん,200\n";

const constantPanel = (page: Page) => page.getByTestId("constant-panel");
const field = (page: Page, name: string) => constantPanel(page).locator(`[data-field=${name}]`);

async function addConstant(page: Page, name: string, value: string) {
  await page.getByRole("button", { name: "新しい定数" }).click();
  await expect(field(page, "name")).toHaveValue(/^定数\d+$/);
  await expect(field(page, "name")).toBeFocused();
  // 名前の欄は全部を選ばず、カーソルは仮の名前の右端。選んでから打って置き換える
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await field(page, "value").fill(value);
  await field(page, "value").press("Enter");
  await expect(page.locator(".constant-item", { hasText: name })).toContainText(value);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

test("定数の型は列と同じ順でテキストから始まり、初期選択は数値", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const panel = constantPanel(page);
  await expect(panel.getByRole("radio").locator("span")).toHaveText(["テキスト", "数値", "通貨", "日付", "日時", "時刻", "真偽値"]);
  await expect(panel.getByRole("radio", { checked: true })).toHaveAccessibleName("数値");
});

test("真偽値の定数は未設定と FALSE を区別し、選択後に空に戻せる", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const panel = constantPanel(page);
  await panel.getByRole("radio", { name: "真偽値" }).click();
  const value = panel.getByRole("combobox", { name: "値", exact: true });
  const item = page.locator(".constant-item");
  await expect(value).toHaveValue("");
  await expect(value.getByRole("option")).toHaveText(["—", "TRUE", "FALSE"]);
  for (const choice of ["FALSE", "TRUE", ""]) {
    await value.selectOption({ value: choice });
    await expect(item).toHaveText("定数1" + choice);
    await expect(value).toHaveValue(choice);
  }
});

test("値が空の定数は名前だけを表示し、0 は表示する", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const status = page.getByTestId("save-status");
  const item = page.locator(".constant-item");
  await expect(item).toHaveText("定数1");
  await expect(status).toHaveAttribute("data-status", "saved");
  await expect(constantPanel(page)).not.toContainText("{定数1}");
  await expect(item).toHaveAttribute("title", "定数1\n数式では {定数1} と書きます");
  const value = field(page, "value");
  await expect(field(page, "percent")).toHaveAccessibleName("パーセント表記");
  await expect(value).not.toHaveAttribute("placeholder");
  await expect(constantPanel(page).getByLabel("メモ")).toHaveCount(0);
  await value.fill("0");
  await value.press("Enter");
  await expect(item.locator(".constant-value")).toHaveText("0");
  await expect(status).toHaveAttribute("data-status", "unsaved");
  await value.fill("");
  await value.press("Enter");
  await expect(item).toHaveText("定数1");
});

test("定数を足して数式で {名前} と使う。{ で候補が出て、値を変えると計算し直し、元に戻せる", async ({ page }) => {
  await addConstant(page, "税率", "0.1");
  // マウスを当てると、省略されていても名前と値の全文が読め、数式での書き方も分かる
  await expect(page.locator(".constant-item", { hasText: "税率" })).toHaveAttribute("title", "税率：0.1\n数式では {税率} と書きます");
  await grid(page).focus();
  await grid(page).press("ArrowRight");
  await startFormulaColumn(page);
  await formulaInput(page).fill("");
  await formulaInput(page).pressSequentially("[単価] * (1 + {税");
  const suggestion = page.locator(".formula-suggestion", { hasText: "{税率}" });
  await expect(suggestion).toContainText("定数　0.1");
  await formulaInput(page).press("Enter");
  await formulaInput(page).pressSequentially(")");
  await expect(formulaInput(page)).toHaveValue("[単価] * (1 + {税率})");
  await expect(panel(page).locator(".fx-constant")).toHaveText("{税率}");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("110");

  await page.locator(".constant-item", { hasText: "税率" }).click();
  await expect(constantPanel(page).getByTestId("constant-users")).toContainText("「売上」の");
  await field(page, "value").fill("0.08");
  await field(page, "value").press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("216");
  await grid(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 1, 1)).toBe("220");
});

test("名前を変えると使っている数式も書き換わる。使っているあいだは削除できず、外すと削除できる", async ({ page }) => {
  await addConstant(page, "送料", "500");
  await grid(page).focus();
  await grid(page).press("ArrowRight");
  await startFormulaColumn(page);
  await formulaInput(page).fill("[単価] + {送料}");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("600");

  await page.locator(".constant-item", { hasText: "送料" }).click();
  await field(page, "name").fill("配送料");
  await field(page, "name").press("Enter");
  await expect(page.locator(".constant-item", { hasText: "配送料" })).toBeVisible();
  const remove = constantPanel(page).getByRole("button", { name: "この定数を削除" });
  await expect(remove).toBeDisabled();
  await expect(constantPanel(page)).toContainText("1つの計算列で使っているので削除できません");

  // 列の設定を開くと、数式が新しい名前に書き換わっている
  const header = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__bluut!.grid!.cellBox(0, 1)))!;
  await page.mouse.click(header.x + cell.x + cell.width / 2, header.y + COLUMN_NUMBER_Y);
  await expect(formulaInput(page)).toHaveValue("[単価] + {配送料}");
  await formulaInput(page).fill("[単価] + 1");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("101");

  await page.locator(".constant-item", { hasText: "配送料" }).click();
  await expect(remove).toBeEnabled();
  await remove.click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.locator(".constant-item")).toHaveCount(0);
  await expect(constantPanel(page)).toHaveCount(0);
});

test("同じ名前の定数は作れず、型に合わない値は理由を出して止める", async ({ page }) => {
  await addConstant(page, "税率", "0.1");
  await page.getByRole("button", { name: "新しい定数" }).click();
  await expect(field(page, "name")).toHaveValue("定数1");
  await field(page, "name").fill("税率");
  await field(page, "name").press("Enter");
  await expect(constantPanel(page).getByRole("alert")).toContainText("同じ名前の定数がすでにあります");
  await expect(field(page, "name")).not.toHaveValue("税率");
  await field(page, "value").fill("abc");
  await field(page, "value").press("Enter");
  await expect(constantPanel(page).getByRole("alert").filter({ hasText: "abc" })).toBeVisible();
  await expect(field(page, "value")).toHaveValue("");
});

test("定数はブックといっしょに保存され、開き直すと戻る", async ({ page }) => {
  await addConstant(page, "税率", "0.1");
  const saved = await saveBook(page);
  const tab = await newBookTab(page);
  await expect(tab.locator(".constant-item")).toHaveCount(0);
  await openSaved(tab, saved);
  await tab.locator(".constant-item", { hasText: "税率" }).click();
  await expect(tab.getByTestId("constant-panel").locator("[data-field=value]")).toHaveValue("0.1");
  await expect(tab.getByTestId("constant-panel").locator("textarea")).toHaveCount(0);
});

test("既存の定数のメモは値を変更して保存し直しても一覧の説明に残る", async ({ page }) => {
  const constant = makeConstant("k1", "税率", "number", undefined, "2026年の消費税");
  const file = await writeBluut({ tables: [], constants: [constant] });
  await openSaved(page, { name: "税率.bluut", mimeType: "application/zip", buffer: Buffer.from(await file.arrayBuffer()) });
  await page.locator(".constant-item").click();
  await expect(field(page, "memo")).toHaveCount(0);
  await field(page, "value").fill("0.1");
  await field(page, "value").press("Enter");
  await expect(page.locator(".constant-value")).toHaveText("0.1");
  const saved = await saveBook(page);
  const tab = await newBookTab(page);
  await openSaved(tab, saved);
  await expect(tab.locator(".constant-item")).toHaveAttribute("title", /2026年の消費税/);
});
