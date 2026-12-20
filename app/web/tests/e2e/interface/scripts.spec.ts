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
  await (await ribbonButton(page, "ユーザー定義関数")).click();
  return page.getByRole("dialog", { name: "ユーザー定義関数", exact: true });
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

test("以前の名前でもユーザー定義関数を検索できる", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("自作関数");
  await page.getByRole("option", { name: /ユーザー定義関数/ }).click();
  await expect(page.getByRole("dialog", { name: "ユーザー定義関数" })).toBeVisible();
});

test("ユーザー定義関数の分岐を計算列に適用し、保存後もコードと計算結果を保持する", async ({ page }) => {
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
  await dialog.getByRole("button", { name: "破棄して閉じる" }).click();
  await expect(dialog).toBeHidden();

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

test("マクロの下書きを残して左の表を編集し、右のエディタから最新の値に対して実行する", async ({ page, context }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("金額を倍にする");
  await dialog.getByTestId("script-source").fill(double);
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
  expect(context.pages()).toHaveLength(1);
  await closeMacro(dialog);
});

test("開発タブから右半分にエディタを開き、閉じると表の幅が戻る", async ({ page }) => {
  const grid = page.getByRole("grid");
  const width = (await grid.boundingBox())!.width;
  await page.getByRole("tab", { name: "操作", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: /マクロ|ユーザー定義関数/ })).toHaveCount(0);
  const editor = await macroEditor(page);
  await expect(page.getByRole("tab", { name: "開発", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(editor.getByTestId("script-source")).toBeFocused();
  for (const w of [1280, 960]) {
    await page.setViewportSize({ width: w, height: 720 });
    const box = (await editor.boundingBox())!;
    expect(box.x).toBe(w / 2);
    expect(box.width).toBe(w / 2);
    const table = (await grid.boundingBox())!;
    expect(table.width).toBeGreaterThan(150);
    expect(table.x + table.width).toBeLessThanOrEqual(box.x);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await editor.getByTestId("script-source").press("Escape");
  await expect(editor).toBeHidden();
  await expect.poll(async () => (await grid.boundingBox())!.width).toBe(width);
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

test("一時停止中にマクロを中止してエディタを閉じたら変更を破棄し、元のブックを操作できる", async ({ page }) => {
  const dialog = await debugMacro(page);
  await dialog.getByTestId("breakpoint-5").click();
  const run = dialog.getByRole("button", { name: "実行", exact: true });
  await expect(run).toHaveAttribute("aria-keyshortcuts", "F5");
  await expect(run).toContainText("F5");
  await run.click();
  await dialog.getByRole("button", { name: "実行する" }).click();
  await expect(dialog.getByTestId("macro-watch")).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("inert", "");
  await dialog.getByRole("button", { name: "中止" }).click();
  await expect(dialog.getByRole("alert")).toContainText("中止");
  await closeMacro(dialog);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await clickCell(page, 0, 0, [120, 160]);
  await page.keyboard.type("200");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
});

test.describe("初回のエディター取得", () => {
  test.use({ serviceWorkers: "block" });

  test("エディターの読み込みに失敗しても表の値を保持して操作できる", async ({ page }) => {
    await page.route("**/assets/*.js", route => route.abort());
    await (await ribbonButton(page, "マクロ")).click();
    await expect(page.getByTestId("error")).toContainText("コードエディターを読み込めませんでした");
    await clickCell(page, 1, 1);
    await page.keyboard.type("C");
    await page.keyboard.press("Enter");
    await expect.poll(() => cellText(page, 1, 1)).toBe("C");
    expect(await cellText(page, 0, 1)).toBe("A");
  });
});

test("F10 と F11 も開始前に確認し、補助関数を飛ばす操作と中に入る操作を切り替えられる", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const consolePane = editor.getByTestId("macro-console");
  const variables = editor.getByTestId("macro-variables");
  await expect(consolePane).toBeInViewport();
  await expect(variables).toBeInViewport();
  await source.fill(`function main(book: Book): void {
  const first = twice(3);
  const second = twice(first);
  console.log(second);
}
function twice(n: number): number {
  return n * 2;
}`);
  await source.press("F11");
  await editor.getByRole("button", { name: "やめる" }).click();
  await expect(editor.locator('[aria-current="step"]')).toHaveCount(0);
  await source.press("F10");
  await editor.getByRole("button", { name: "実行する" }).click();
  const at = (line: number) => expect(editor.getByTestId("breakpoint-" + line)).toHaveAttribute("aria-current", "step");
  await at(2);
  await page.keyboard.press("F10");
  await at(3);
  await expect(variables.getByRole("term").filter({ hasText: /^first$/ })).toBeVisible();
  await page.keyboard.press("F11");
  await at(7);
  await expect(variables.getByRole("term").filter({ hasText: /^n$/ })).toBeVisible();
  await expect(variables.getByRole("definition").filter({ hasText: /^6$/ })).toBeVisible();
  await page.keyboard.press("F5");
  await expect(consolePane).toContainText("12");
  await expect(variables.getByRole("term")).toHaveCount(0);
  await expect(variables).toBeInViewport();
});

test("ライブラリのマクロは別のブックで下書きに読み込め、削除しても下書きに影響しない", async ({ page, context }) => {
  const original = await macroEditor(page);
  const name = "売上を倍にする";
  await original.getByTestId("macro-name").fill(name);
  await original.getByTestId("script-source").fill(double);
  const library = (p: Page) => p.getByRole("dialog", { name: "マクロライブラリ" });
  await original.getByRole("button", { name: "ライブラリ" }).click();
  await expect(library(page).getByTestId("library-name")).toHaveValue(name);
  await library(page).getByRole("button", { name: "保存", exact: true }).click();
  await expect(library(page).getByText(name, { exact: true })).toBeVisible();

  // 保存後の編集はライブラリに自動で反映せず、上書きの取り消しでも元のコードを保つ。
  await library(page).getByRole("button", { name: "閉じる" }).click();
  await original.getByTestId("script-source").fill("function main() {}");
  await original.getByRole("button", { name: "ライブラリ" }).click();
  await library(page).getByRole("button", { name: "保存", exact: true }).click();
  await expect(library(page).getByRole("alert")).toContainText("上書き");
  await library(page).getByRole("button", { name: "やめる" }).click();
  await library(page).getByRole("button", { name: "閉じる" }).click();

  const other = await context.newPage();
  await openApp(other);
  await importCsv(other, csv("売上.csv", "金額,商品\n40,C\n35,D\n"));
  const editor = await macroEditor(other);
  const openLibrary = editor.getByRole("button", { name: "ライブラリ" });
  await openLibrary.click();
  await library(other).getByRole("button", { name: "読み込む", exact: true }).click();
  await expect(library(other)).toBeHidden();
  await expect(editor.getByTestId("script-source")).toHaveValue(double);
  await expect(editor.getByRole("button", { name: "ブックに反映" })).toBeEnabled();
  await expect.poll(() => cellText(other, 0, 0)).toBe("40");
  await openLibrary.click();
  await library(other).getByRole("button", { name: "削除", exact: true }).click();
  await library(other).getByRole("button", { name: "削除する", exact: true }).click();
  await expect(library(other).getByRole("button", { name: "読み込む", exact: true })).toHaveCount(0);
  await library(other).getByRole("button", { name: "閉じる" }).click();
  await runWithF5(editor);
  await expect(editor.getByTestId("macro-console")).toContainText("更新完了");
  await expect.poll(() => cellText(other, 0, 0)).toBe("80");
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
});

test("コード補完はブックのテーブル名と列名を提案し、Esc は候補だけを閉じる", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const list = editor.getByRole("listbox");
  const start = 'function main(book: Book): void {\n  book.';
  await source.fill(start + "ta");
  await source.press("Control+Space");
  await expect(list.getByRole("option", { name: "table", exact: true })).toBeVisible();
  await source.press("Escape");
  await expect(list).toBeHidden();
  await expect(source).toHaveValue(start + "ta");
  await source.press("Control+Space");
  await list.getByRole("option", { name: "table", exact: true }).click();
  await expect(source).toHaveValue(start + "table");
  await page.keyboard.type('("');
  await source.press("Control+Space");
  await expect(list.getByRole("option", { name: "売上" })).toBeVisible();
  await source.press("Enter");
  await expect(source).toHaveValue(start + 'table("売上');
  await page.keyboard.type('").column("金');
  await source.press("Control+Space");
  await expect(list.getByRole("option", { name: "金額" })).toBeVisible();
  await source.press("Tab");
  await expect(source).toHaveValue(start + 'table("売上").column("金額');
});

test("実行前に構文と型を検査し、修正するとエラーが消える。診断で表は更新しない", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const problems = editor.getByTestId("macro-diagnostics");
  const program = (value: string) => `function main(book: Book): void {
  book.table("売上").column("金額").setValues([${value}, 0]);
}`;
  await source.fill(program("1 +"));
  await expect(problems).toContainText("TS1109");
  await source.fill(program('"a"'));
  await problems.getByRole("button", { name: /TS2322/ }).click();
  await expect(source).toBeFocused();
  expect(await source.evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd))).toBe('"a"');
  await source.fill(program("42"));
  await expect(problems).toBeHidden();
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
});
