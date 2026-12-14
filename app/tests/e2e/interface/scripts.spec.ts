import { expect, test, type Locator, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, startFormulaColumn, waitForGridDrawn } from "../helpers";
import { closeMacro, macroEditor, runWithF5 } from "./macroEditor";

const tax = `function TAX(amount: number): number {
  if (amount < 0) return 0;
  return Math.floor(amount * 0.08);
}`;

const double = `function twice(n: number): number { return n * 2; }

function main(book: Book): void {
  const amounts = book.table("売上").column("金額");
  amounts.setValues(amounts.values().map(n => typeof n === "number" ? twice(n) : n));
  console.log("更新完了");
}`;

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", "金額,商品\n129,A\n-20,B\n"));
  await waitForGridDrawn(page);
});

async function functionEditor(page: Page) {
  await (await ribbonButton(page, "自作関数")).click();
  return page.getByRole("dialog", { name: "自作関数", exact: true });
}

async function apply(dialog: Locator, source: string) {
  await dialog.getByTestId("script-source").fill(source);
  const highlight = dialog.locator(".script-highlight");
  await expect(highlight).toBeVisible();
  await expect(highlight).toHaveText(source);
  const colors = await highlight.locator("span").evaluateAll((tokens) => tokens.map((token) => getComputedStyle(token).color));
  expect(new Set(colors).size).toBeGreaterThan(1);
  await dialog.getByRole("button", { name: "ブックに反映" }).click();
  await expect(dialog.getByRole("status")).toContainText("ブックに反映しました。");
}

async function reopen(page: Page) {
  const file = await saveBook(page);
  await openApp(page);
  await openSaved(page, file);
  await waitForGridDrawn(page);
}

test("自作関数の分岐を計算列に適用し、保存後もコードと計算結果を保持する", async ({ page }) => {
  const dialog = await functionEditor(page);
  await expect(dialog.getByTestId("script-source")).toHaveValue(/^function TAX\(/);
  await apply(dialog, tax);
  await dialog.getByRole("button", { name: "閉じる" }).click();

  await startFormulaColumn(page);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  const input = panel.getByRole("textbox", { name: "数式" });
  await expect(input).toBeFocused();
  await input.fill("TAX([金額])");
  await expect(panel.getByTestId("formula-type")).toHaveText("結果の型：数値");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("10");
  await expect.poll(() => cellText(page, 1, 1)).toBe("0");

  await reopen(page);
  await expect.poll(() => cellText(page, 0, 1)).toBe("10");
  await expect.poll(() => cellText(page, 1, 1)).toBe("0");
  await functionEditor(page);
  await expect(dialog.getByTestId("script-source")).toHaveValue(tax);
});

test("名前のない下書きも F5 で確認し、取り消したときは実行せず、確認後だけ表を更新する", async ({ page }) => {
  const dialog = await macroEditor(page);
  const source = dialog.getByTestId("script-source");
  const run = dialog.getByRole("button", { name: "実行", exact: true });
  await source.fill("   ");
  await expect(run).toBeDisabled();
  await source.fill(double);
  await expect(run).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "ブックに反映" })).toBeDisabled();
  await source.press("F5");
  await expect(dialog.getByRole("alert")).toContainText("元に戻せなくなります");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(source).toHaveValue(double);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");

  await source.press("F5");
  await dialog.getByRole("button", { name: "実行する" }).click();
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await expect.poll(() => cellText(page, 0, 0)).toBe("258");
  await expect(dialog.getByTestId("macro-name")).toHaveValue("");
  await expect(source).toHaveValue(double);
});

test("実行ボタンは編集中のコードを確認後に動かし、ブックには実行結果と元のコードが残る", async ({ page }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("金額を更新");
  await apply(dialog, double);
  const triple = double.replace("n * 2", "n * 3");
  await dialog.getByTestId("script-source").fill(triple);
  await dialog.getByRole("button", { name: "実行", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("金額を更新");
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await dialog.getByRole("button", { name: "実行する" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("387");
  await expect(dialog.getByTestId("script-source")).toHaveValue(triple);
  await expect(dialog.getByRole("button", { name: "ブックに反映" })).toBeEnabled();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await Promise.all([
    dialog.page().waitForEvent("close"),
    dialog.getByRole("button", { name: "破棄して閉じる" }).click(),
  ]);

  await reopen(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("387");
  const reopened = await macroEditor(page);
  await expect(reopened.getByTestId("macro-name")).toHaveValue("金額を更新");
  await expect(reopened.getByTestId("script-source")).toHaveValue(double);
});

test("保存したマクロはブックを開いた時や確認を取り消した時には実行せず、明示的に実行すると更新する", async ({ page }) => {
  let dialog = await macroEditor(page);
  await expect(dialog.getByTestId("script-source")).toHaveValue(/^function main\(book: Book\): void/);
  await dialog.getByTestId("macro-name").fill("金額を倍にする");
  await apply(dialog, double);
  await closeMacro(dialog);
  await reopen(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");

  dialog = await macroEditor(page);
  await expect(dialog.getByTestId("macro-name")).toHaveValue("金額を倍にする");
  await expect(dialog.getByTestId("script-source")).toHaveValue(double);
  await dialog.getByTestId("script-source").press("F5");
  await expect(dialog.getByRole("alert")).toContainText("金額を倍にする");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");

  await runWithF5(dialog);
  await expect(dialog.getByRole("status")).toContainText("更新完了");
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await closeMacro(dialog);
  await expect.poll(() => cellText(page, 0, 0)).toBe("258");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-40");
});

test("マクロが途中で失敗した場合は書き換えを反映しない", async ({ page }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("書き込み後に失敗");
  await apply(dialog, double.replace('console.log("更新完了");', 'console.log("失敗直前"); throw new Error("中止");'));
  await dialog.getByRole("button", { name: "実行", exact: true }).click();
  await dialog.getByRole("button", { name: "実行する" }).click();
  await expect(dialog.getByRole("alert")).toContainText("中止");
  await expect(dialog.getByTestId("macro-console")).toContainText("失敗直前");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-20");
  await closeMacro(dialog);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
});

async function debugMacro(page: Page) {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("金額を更新");
  await apply(dialog, `function main(book: Book): void {
  let amount = 258; console.log("開始", amount);
  amount += 1;
  book.table("売上").column("金額").setValues([amount, -40]);
  console.log("更新完了", amount);
}`);
  return dialog;
}

test("行番号でブレークポイントを切り替え、実行前のローカル変数を確認して F5 で再開する", async ({ page }) => {
  const dialog = await debugMacro(page);
  const line = dialog.getByTestId("breakpoint-3");
  await expect(line).toHaveAttribute("aria-pressed", "false");
  await line.click();
  await expect(line).toHaveAttribute("aria-pressed", "true");
  await line.click();
  await expect(line).toHaveAttribute("aria-pressed", "false");
  await line.click();
  await runWithF5(dialog);
  const watch = dialog.getByTestId("macro-watch");
  await expect(line).toHaveAttribute("aria-current", "step");
  await expect(watch.getByRole("term").filter({ hasText: /^amount$/ })).toBeVisible();
  await expect(watch.getByRole("definition").filter({ hasText: /^258$/ })).toBeVisible();
  await expect(dialog.getByTestId("macro-console")).toContainText("開始 258");
  await expect(dialog.getByRole("button", { name: "再開", exact: true })).toHaveAttribute("aria-keyshortcuts", "F5");
  await dialog.page().keyboard.press("F5");
  await expect(watch).toBeHidden();
  await expect(dialog.getByRole("status")).toContainText("更新完了 259");
  await expect(dialog.getByTestId("macro-console")).toContainText("開始 258 更新完了 259");
  await closeMacro(dialog);
  await expect.poll(() => cellText(page, 0, 0)).toBe("259");
});

test("金額を書き換えた後のブレークポイントで中止するとブックの値は変わらない", async ({ page }) => {
  const dialog = await debugMacro(page);
  await dialog.getByTestId("breakpoint-5").click();
  await runWithF5(dialog);
  const watch = dialog.getByTestId("macro-watch");
  await expect(dialog.getByTestId("breakpoint-5")).toHaveAttribute("aria-current", "step");
  await expect(watch.getByRole("definition").filter({ hasText: /^259$/ })).toBeVisible();
  await dialog.getByRole("button", { name: "中止" }).click();
  await expect(dialog.getByRole("alert")).toContainText("中止");
  await expect(dialog.getByTestId("macro-console")).toContainText("開始 258");
  await expect(watch).toBeHidden();
  await closeMacro(dialog);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-20");
});

test("マクロの下書きを残して親の表を編集し、同じ窓から最新の値に対して実行する", async ({ page, context }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("金額を倍にする");
  await dialog.getByTestId("script-source").fill(double);
  await page.bringToFront();
  await clickCell(page, 0, 0, [120, 160]);
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("150");

  await (await ribbonButton(page, "マクロ")).click();
  await expect(dialog.getByTestId("macro-name")).toHaveValue("金額を倍にする");
  await expect(dialog.getByTestId("script-source")).toHaveValue(double);
  await dialog.getByRole("button", { name: "ブックに反映" }).click();
  await expect(dialog.getByRole("status")).toContainText("ブックに反映しました。");
  await runWithF5(dialog);
  await expect(dialog.getByRole("status")).toContainText("更新完了");
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await expect.poll(() => cellText(page, 0, 0)).toBe("300");
  expect(context.pages()).toHaveLength(2);
  await closeMacro(dialog);
});

test("ポップアップを拒否した場合は親画面のダイアログでマクロを実行できる", async ({ page, context }) => {
  await page.evaluate(() => { window.open = () => null; });
  await (await ribbonButton(page, "マクロ")).click();
  const dialog = page.getByRole("dialog", { name: "マクロ", exact: true });
  await dialog.getByTestId("macro-name").fill("金額を倍にする");
  await apply(dialog, double);
  await runWithF5(dialog);
  await expect(dialog.getByRole("status")).toContainText("更新完了");
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toBeHidden();
  expect(context.pages()).toHaveLength(1);
  await expect.poll(() => cellText(page, 0, 0)).toBe("258");
});

test("親タブを閉じてもマクロの下書きを読めるがブックには反映できない", async ({ page }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("作成中");
  await dialog.getByTestId("script-source").fill(double);
  const applyButton = dialog.getByRole("button", { name: "ブックに反映" });
  await expect(applyButton).toBeEnabled();
  await page.close();
  await expect(applyButton).toBeDisabled();
  await expect(dialog.getByTestId("macro-name")).toHaveValue("作成中");
  await expect(dialog.getByTestId("script-source")).toBeVisible();
  await expect(dialog.getByTestId("script-source")).toHaveValue(double);
});

test("別のブックに切り替えると、前のブック用の下書きは残し、反映と実行を止める", async ({ page }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("前のブック用");
  await dialog.getByTestId("script-source").fill(double);
  await importCsv(page, csv("新規.csv", "金額,商品\n21,C\n"));
  await expect(dialog.getByRole("alert")).toContainText("接続が切れました");
  await expect(dialog.getByTestId("script-source")).toHaveValue(double);
  await expect(dialog.getByRole("button", { name: "ブックに反映" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "実行", exact: true })).toBeDisabled();
  await expect.poll(() => cellText(page, 0, 0)).toBe("21");
});

test("一時停止中にマクロの窓を閉じたら変更を破棄し、元のブックを操作できる", async ({ page }) => {
  const dialog = await debugMacro(page);
  await dialog.getByTestId("breakpoint-5").click();
  const run = dialog.getByRole("button", { name: "実行", exact: true });
  await expect(run).toHaveAttribute("aria-keyshortcuts", "F5");
  await expect(run).toContainText("F5");
  await run.click();
  await dialog.getByRole("button", { name: "実行する" }).click();
  await expect(dialog.getByTestId("macro-watch")).toBeVisible();
  await dialog.page().close();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await clickCell(page, 0, 0, [120, 160]);
  await page.keyboard.type("200");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
});
