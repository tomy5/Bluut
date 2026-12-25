import { expect, test, type Locator, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, startFormulaColumn, waitForGridDrawn } from "../helpers";
import { closeMacro, macroEditor, runOnBook } from "./macroEditor";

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
  await input.fill("ta");
  await expect(panel.getByRole("option", { name: /TAX\(amount: number\): number/ })).toBeVisible();
  await input.press("Tab");
  await expect(input).toHaveValue("TAX(");
  await expect(panel.getByTestId("formula-hint").locator("strong")).toHaveText("amount");
  await page.keyboard.insertText("[金額])");
  await expect(panel.getByTestId("formula-type")).toHaveText("結果の型：数値");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("10");
  await expect.poll(() => cellText(page, 1, 1)).toBe("0");

  await reopen(page);
  await expect.poll(() => cellText(page, 0, 1)).toBe("10");
  await expect.poll(() => cellText(page, 1, 1)).toBe("0");
  await functionEditor(page);
  await expect(dialog.getByTestId("script-source")).toHaveValue(tax);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await clickCell(page, 0, 3);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.keyboard.type("=tax");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("formula-assist").getByTestId("formula-hint").locator("strong")).toHaveText("amount");
});

test("テンプレート文字列で列の値と計算結果を組み合わせる", async ({ page }) => {
  const dialog = await functionEditor(page);
  await apply(dialog, 'function LABEL(item: string, n: number): string { return `${item}：${n * 2}円`; }');
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await startFormulaColumn(page);
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("LABEL([商品], [金額])");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("A：258円");
});

test("ユーザー定義関数では許可された Math の演算だけを提案し、引数とローカル変数も補完する", async ({ page }) => {
  const dialog = await functionEditor(page);
  const source = dialog.getByTestId("script-source");
  const list = dialog.getByRole("listbox");
  const start = "function TAX(amount: number): number {\n  const amountTax = amount * 0.08;\n  return Math";
  await source.fill(start);
  await source.press(".");
  await expect.poll(async () => (await list.getByRole("option").allTextContents()).sort()).toEqual([
    "abs", "ceil", "exp", "floor", "log", "max", "min", "pow", "round", "sign", "sqrt", "trunc",
  ]);
  await list.getByRole("option", { name: "floor", exact: true }).click();
  await expect(source).toHaveValue(start + ".floor");
  await source.fill(start + ".floor(amo");
  await source.press("Control+Space");
  await expect(list.getByRole("option", { name: "amount", exact: true })).toBeVisible();
  await source.press("Escape");
  await expect(list).toBeHidden();
  await expect(dialog).toBeVisible();
  await source.press("Control+Space");
  await list.getByRole("option", { name: "amountTax", exact: true }).click();
  await expect(source).toHaveValue(start + ".floor(amountTax");
  await source.fill(start + ".random();\n}");
  await expect(dialog.getByTestId("macro-diagnostics").getByRole("button")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "ブックで実行" })).toHaveCount(0);
  await expect(dialog.getByTestId("macro-watch")).toHaveCount(0);
});

test("ユーザー定義関数の診断から未定義の変数に移動し、修正して反映したコードは整形される", async ({ page }) => {
  const dialog = await functionEditor(page);
  const source = dialog.getByTestId("script-source");
  const problems = dialog.getByTestId("macro-diagnostics");
  await source.fill("function TAX(amount:number):number{\nreturn Math.floor(amunt*0.08);\n}");
  await problems.getByRole("button", { name: /amunt/ }).click();
  await expect(source).toBeFocused();
  expect(await source.evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd))).toBe("amunt");
  await page.keyboard.insertText("amount");
  await expect(problems).toBeHidden();
  await dialog.getByRole("button", { name: "ブックに反映" }).click();
  await expect(dialog.getByRole("status")).toContainText("ブックに反映しました。");
  const formatted = "function TAX(amount: number): number {\n  return Math.floor(amount * 0.08);\n}";
  await expect(source).toHaveValue(formatted);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await functionEditor(page);
  await expect(source).toHaveValue(formatted);
});

test("ユーザー定義関数で改行・Tab・コメント切替を使い、コード内を検索できる", async ({ page }) => {
  const dialog = await functionEditor(page);
  const source = dialog.getByTestId("script-source");
  const header = "function TAX(amount: number): number {";
  await source.fill(header + "}");
  await source.press("ArrowLeft");
  await source.press("Enter");
  await expect(source).toHaveValue(header + "\n  \n}");
  await source.press("Tab");
  await page.keyboard.insertText("return amount;");
  await expect(source).toHaveValue(header + "\n    return amount;\n}");
  await source.press("Control+Slash");
  await expect(source).toHaveValue(header + "\n    // return amount;\n}");
  await source.press("ControlOrMeta+f");
  const find = dialog.getByTestId("macro-find");
  await expect(find).toBeFocused();
  await find.fill("return");
  await find.press("Enter");
  await expect(dialog.locator("mark")).toHaveText("return");
  await find.press("Escape");
  await expect(source).toBeFocused();
  await expect(page.locator(".find-bar")).toHaveCount(0);
});

test("ユーザー定義関数の下書きをF5でテストし、引数変更で結果を消し、ブックを変更しない", async ({ page }) => {
  const dialog = await functionEditor(page);
  const source = dialog.getByTestId("script-source");
  await source.fill('function SHOW(x: string, n: number, upper: boolean): string { return upper ? x.trim().toUpperCase() + String(DOUBLE(n)) : x; }\nfunction DOUBLE(n: number): number { return n * 2; }');
  const trial = dialog.locator(".function-trial");
  await trial.getByLabel("テストする関数").selectOption("SHOW");
  await trial.getByLabel("x", { exact: true }).fill("  abc ");
  await trial.getByLabel("upper").selectOption("true");
  await trial.getByLabel("n", { exact: true }).press("F5");
  const result = trial.getByTestId("function-result");
  await expect(result).toContainText("数値を入力");
  await trial.getByLabel("n", { exact: true }).fill("12");
  await page.keyboard.press("F5");
  await expect(result.locator("code")).toHaveText('"ABC24"');
  await trial.getByLabel("n", { exact: true }).fill("14");
  await expect(result).toBeEmpty();
  await dialog.getByRole("button", { name: "テスト実行" }).click();
  await expect(result.locator("code")).toHaveText('"ABC28"');
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await dialog.getByRole("button", { name: "破棄して閉じる" }).click();
  await functionEditor(page);
  await expect(source).toHaveValue(/^function TAX/);
});

test("関数管理で追加・改名・単独削除し、ライブラリから依存関数ごと戻せる", async ({ page }) => {
  const dialog = await functionEditor(page);
  const source = dialog.getByTestId("script-source");
  await dialog.getByTestId("function-add").click();
  await expect(source).toHaveValue(/function FUNC1/);
  await dialog.getByTestId("function-rename").click();
  await dialog.getByTestId("function-name").fill("SUM");
  await dialog.getByTestId("function-name").press("Enter");
  await expect(dialog.locator(".function-explorer").getByRole("alert")).toContainText("既存の名前");
  await expect(source).toHaveValue(/function FUNC1/);
  await dialog.getByTestId("function-name").fill("NET");
  await dialog.getByTestId("function-name").press("Enter");
  await expect(source).toHaveValue(/function NET/);
  await source.fill(tax + "\nfunction NET(value: number): number { return value + TAX(value); }");
  const list = dialog.locator(".function-list");
  await list.getByText("TAX").click();
  await expect(dialog.getByTestId("function-delete")).toBeDisabled();
  await dialog.getByTestId("function-rename").click();
  await dialog.getByTestId("function-name").fill("FEE");
  await dialog.getByTestId("function-name").press("Enter");
  await expect(source).toHaveValue(/value \+ FEE\(value\)/);
  await list.getByText("NET").click();
  await dialog.getByTestId("function-library-save").click();
  await dialog.getByTestId("function-delete").click();
  await dialog.getByRole("button", { name: "削除する", exact: true }).click();
  await expect(source).not.toHaveValue(/NET/);
  await expect(source).toHaveValue(/function FEE/);
  await source.fill("");
  await dialog.getByTestId("function-library-load").click();
  await expect(source).toHaveValue(/function FEE[\s\S]+function NET/);
  await expect(list.getByText("NET")).toBeVisible();
});

test("JSDocを関数一覧・数式入力に表示し、使用中の関数を保護する", async ({ page }) => {
  const dialog = await functionEditor(page);
  await apply(dialog, "/** 消費税額\n * @param amount 税抜金額\n */\n" + tax);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await (await ribbonButton(page, "関数一覧")).click();
  const guide = page.getByTestId("formula-guide");
  await expect(guide).toContainText("消費税額");
  await expect(guide).toContainText("TAX(amount: number): number");
  await page.keyboard.press("Escape");
  await startFormulaColumn(page);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  const input = panel.getByRole("textbox", { name: "数式" });
  await input.fill("TAX(");
  await expect(panel.getByTestId("formula-hint")).toContainText("税抜金額");
  await input.fill("TAX([金額])");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("10");
  await functionEditor(page);
  await expect(dialog.locator(".function-explorer")).toContainText("売上 [");
  await expect(dialog.getByTestId("function-delete")).toBeDisabled();
  await expect(dialog.getByTestId("function-rename")).toBeDisabled();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await reopen(page);
  await (await ribbonButton(page, "関数一覧")).click();
  await expect(guide).toContainText("消費税額");
});

test("共通エディタで括弧と引用符を補い、診断・整形・折りたたみを使う", async ({ page }) => {
  const dialog = await functionEditor(page);
  const source = dialog.getByTestId("script-source");
  await source.fill("");
  await page.keyboard.type('("');
  await expect(source).toHaveValue('("")');
  await source.fill("function F(x:number):number{\nreturn Math.pow(x,2);\n}");
  await dialog.getByRole("button", { name: "整形", exact: true }).click();
  await expect(source).toHaveValue(/Math.pow\(x, 2\)/);
  await dialog.getByRole("button", { name: "折りたたむ" }).click();
  await expect(dialog.locator(".script-folded")).toContainText("…");
  await dialog.locator(".script-folded").click();
  await source.fill("function F(x:number):number { return Math.pow(x, 2); }");
  await source.evaluate((field: HTMLTextAreaElement) => {
    const open = field.value.indexOf("(x,");
    field.setSelectionRange(open, open);
  });
  await expect(dialog.locator(".script-brace")).toHaveText(["(", ")"]);
  await source.fill("function F(x:number):number { return a + b; }");
  await expect(dialog.getByTestId("macro-diagnostics").getByRole("button")).toHaveCount(2);
  await expect(dialog.locator(".script-highlight .script-issue").first()).toBeVisible();
  await source.fill("function F(x:number):number { return Math.pow(");
  await expect(dialog.getByTestId("script-signature")).toContainText("number");
});

test("名前のない下書きは F5 で確認なしに試せる。ブックで実行して確認したときだけ表を更新する", async ({ page }) => {
  const dialog = await macroEditor(page);
  const source = dialog.getByTestId("script-source");
  const run = dialog.getByRole("button", { name: "テスト実行", exact: true });
  await dialog.getByTestId("macro-name").fill("");
  await source.fill("   ");
  await expect(run).toBeDisabled();
  await source.fill(double);
  await expect(run).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "ブックに反映" })).toBeDisabled();
  await source.press("F5");
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-20");

  const commit = dialog.getByRole("button", { name: "ブックで実行", exact: true });
  await commit.click();
  await expect(dialog.getByRole("alert")).toContainText("一度に取り消せます");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(source).toHaveValue(double);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");

  await commit.click();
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
  await dialog.getByRole("button", { name: "ブックで実行", exact: true }).click();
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
  await dialog.getByRole("button", { name: "ブックで実行", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("金額を倍にする");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");

  await runOnBook(dialog);
  await expect(dialog.getByRole("status")).toContainText("更新完了");
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await closeMacro(dialog);
  await expect.poll(() => cellText(page, 0, 0)).toBe("258");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-40");
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-20");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => cellText(page, 0, 0)).toBe("258");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-40");
});

test("main がないモジュールを保存して開き直し、選択したマクロだけを試してからブックで実行する", async ({ page }) => {
  const editor = await macroEditor(page);
  await editor.getByRole("textbox", { name: "モジュール名", exact: true }).fill("集計");
  await apply(editor, `function twice(n: number): number { return n * 2; }

function 確認(): void {
  console.log("確認のみ");
}

function 倍額(book: Book): void {
  const amounts = book.table("売上").column("金額");
  amounts.setValues(amounts.values().map(n => typeof n === "number" ? twice(n) : n));
  console.log("倍額を計算");
}`);
  await closeMacro(editor);
  await reopen(page);
  const reopened = await macroEditor(page);
  const run = reopened.getByRole("combobox", { name: "実行するマクロ" });
  const source = reopened.getByTestId("script-source");
  const log = reopened.getByTestId("macro-console");
  await expect(run.getByRole("option")).toHaveText(["確認", "倍額"]);
  await expect(run).toHaveValue("確認");
  await source.press("F5");
  await expect(log).toContainText("確認のみ");
  await expect(log).not.toContainText("倍額を計算");
  await run.selectOption("倍額");
  await source.press("F5");
  await expect(log).toContainText("倍額を計算");
  await expect(log).not.toContainText("確認のみ");
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await runOnBook(reopened);
  await expect.poll(() => cellText(page, 0, 0)).toBe("258");
  await expect.poll(() => cellText(page, 1, 0)).toBe("-40");
});

test("main を優先し、別のマクロを選んでステップ実行するとその先頭で停止する", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await source.fill(`function report(): void {
  console.log("report only");
}
function main(): void {
  console.log("main only");
}`);
  const run = editor.getByRole("combobox", { name: "実行するマクロ" });
  await expect(run).toHaveValue("main");
  await run.selectOption("report");
  await source.press("F10");
  await expect(editor.getByTestId("breakpoint-2")).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("F5");
  await expect(editor.getByTestId("macro-console")).toContainText("report only");
  await expect(editor.getByTestId("macro-console")).not.toContainText("main only");
});

test("単一の関数を書き換えた直後の F5 で以前の名前を使わない", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await source.press("F5");
  await expect(editor.getByTestId("macro-console")).toContainText("売上");
  await source.fill('function report() { console.log("new entry"); }');
  await source.press("F5");
  await expect(editor.getByTestId("macro-console")).toContainText("new entry");
});

test("選択したマクロの改名後は実行先を選び直すまで別の関数を動かさない", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const run = editor.getByRole("combobox", { name: "実行するマクロ" });
  const code = 'function main() { console.log("main"); }\nfunction report() { console.log("report"); }';
  await source.fill(code);
  await run.selectOption("report");
  await source.fill(code.replace("function report", "function summary"));
  await expect(run).toHaveValue("");
  await expect(editor.getByRole("button", { name: "テスト実行", exact: true })).toBeDisabled();
  await expect(editor.getByRole("button", { name: "ブックで実行", exact: true })).toBeDisabled();
  await run.selectOption("summary");
  await source.press("F5");
  await expect(editor.getByTestId("macro-console")).toContainText("report");
});

test("マクロが途中で失敗した場合は書き換えを反映しない", async ({ page }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("書き込み後に失敗");
  await apply(dialog, double.replace('console.log("更新完了");', 'console.log("失敗直前"); throw new Error("中止");'));
  await dialog.getByRole("button", { name: "ブックで実行", exact: true }).click();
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
  await runOnBook(dialog);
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
  await runOnBook(dialog);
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

test("最小化中は表を全幅で編集でき、実行キーは復元後だけ最新の値に対して働く", async ({ page, context }) => {
  const grid = page.getByRole("grid");
  const width = (await grid.boundingBox())!.width;
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("金額を倍にする");
  await dialog.getByTestId("script-source").fill(double);
  await dialog.getByRole("button", { name: "最小化" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await grid.boundingBox())!.width).toBe(width);
  await clickCell(page, 0, 0, [120, 160]);
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("150");

  for (const key of ["F5", "F10", "F11"]) await page.keyboard.press(key);
  await macroEditor(page);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByTestId("macro-name")).toHaveValue("金額を倍にする");
  await expect(dialog.getByTestId("script-source")).toHaveValue(double);
  await dialog.getByRole("button", { name: "ブックに反映" }).click();
  await expect(dialog.getByRole("status")).toContainText("ブックに反映しました。");
  await runOnBook(dialog);
  await expect(dialog.getByRole("status")).toContainText("更新完了");
  await expect(dialog.getByTestId("macro-console")).toContainText("更新完了");
  await expect.poll(() => cellText(page, 0, 0)).toBe("300");
  expect(context.pages()).toHaveLength(1);
  await closeMacro(dialog);
});

test("開発タブから開いたエディターは表の幅を変えず、移動・最大化・復元・画面幅の変更に対応する", async ({ page }) => {
  const grid = page.getByRole("grid");
  const width = (await grid.boundingBox())!.width;
  await page.getByRole("tab", { name: "操作", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: /マクロ|ユーザー定義関数/ })).toHaveCount(0);
  const editor = await macroEditor(page);
  await expect(page.getByRole("tab", { name: "開発", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(editor.getByTestId("script-source")).toBeFocused();
  expect((await grid.boundingBox())!.width).toBe(width);
  const title = editor.locator(".macro-title");
  const before = (await editor.boundingBox())!;
  const bar = (await title.boundingBox())!;
  await page.mouse.move(bar.x + 24, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 24 + (before.x > 50 ? -40 : 40), bar.y + bar.height / 2, { steps: 5 });
  await page.mouse.up();
  const moved = (await editor.boundingBox())!;
  expect(moved.x).not.toBe(before.x);
  await editor.getByRole("button", { name: "最大化" }).click();
  expect((await editor.boundingBox())!.width).toBeGreaterThan(moved.width);
  await editor.getByRole("button", { name: "元のサイズに戻す" }).click();
  expect(await editor.boundingBox()).toEqual(moved);
  const grip = (await editor.locator(".macro-resize").boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 50, grip.y - 20, { steps: 5 });
  await page.mouse.up();
  const resized = (await editor.boundingBox())!;
  expect(resized.width).toBeLessThan(moved.width);
  expect(resized.height).toBeLessThan(moved.height);
  await page.setViewportSize({ width: 960, height: 620 });
  await expect(editor).toBeInViewport({ ratio: 1 });
  await editor.getByRole("button", { name: "最小化" }).click();
  await page.getByRole("button", { name: "マクロを復元" }).click();
  await expect(editor).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await editor.getByTestId("script-source").press("Escape");
  await expect(editor).toBeHidden();
  await expect.poll(async () => (await grid.boundingBox())!.width).toBe(width);
});

test("別のブックに切り替えると、前のブック用の下書きは残し、反映と実行を止める", async ({ page }) => {
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("前のブック用");
  await dialog.getByTestId("script-source").fill(double);
  await dialog.getByRole("button", { name: "最小化" }).click();
  await importCsv(page, csv("新規.csv", "金額,商品\n21,C\n"));
  await macroEditor(page);
  await expect(dialog.getByRole("alert")).toContainText("接続が切れました");
  await expect(dialog.getByTestId("script-source")).toHaveValue(double);
  await expect(dialog.getByRole("button", { name: "ブックに反映" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "ブックで実行", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "テスト実行", exact: true })).toBeDisabled();
  await expect.poll(() => cellText(page, 0, 0)).toBe("21");
});

test("一時停止中にマクロを中止してエディタを閉じたら変更を破棄し、元のブックを操作できる", async ({ page }) => {
  const dialog = await debugMacro(page);
  await dialog.getByTestId("breakpoint-5").click();
  const run = dialog.getByRole("button", { name: "テスト実行", exact: true });
  await expect(run).toHaveAttribute("aria-keyshortcuts", "F5");
  await expect(run).toContainText("F5");
  await run.click();
  await expect(dialog.getByTestId("macro-watch")).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("inert", "");
  await expect(dialog.getByRole("button", { name: "最小化" })).toBeDisabled();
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

test("F10 で補助関数を飛ばし、F11 で中に入り、Shift+F11 で戻る。再開後も表は変えない", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const consolePane = editor.getByTestId("macro-console");
  const variables = editor.getByTestId("macro-variables");
  await expect(consolePane).toBeInViewport();
  await expect(variables).toBeInViewport();
  await source.fill(`function main(book: Book): void {
  const first = twice(3);
  const second = twice(first);
  book.table("売上").column("金額").setValues([second, 0]);
  console.log(second);
}
function twice(n: number): number {
  const result = n * 2;
  return result;
}`);
  await source.press("F11");
  await expect(editor.getByTestId("breakpoint-2")).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("Shift+F5");
  await expect(editor.getByRole("alert")).toContainText("中止");
  await expect(editor.locator('[aria-current="step"]')).toHaveCount(0);
  await source.press("F10");
  const at = (line: number) => expect(editor.getByTestId("breakpoint-" + line)).toHaveAttribute("aria-current", "step");
  await at(2);
  await expect(editor.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("F10");
  await at(3);
  await expect(variables.getByRole("term").filter({ hasText: /^first$/ })).toBeVisible();
  await page.keyboard.press("F11");
  await at(8);
  const stack = editor.getByRole("region", { name: "呼び出し履歴" }).getByRole("listitem");
  await expect(stack).toHaveText([/twice\s*8/, /main\s*3/]);
  await expect(variables.getByRole("term").filter({ hasText: /^n$/ })).toBeVisible();
  await expect(variables.getByRole("definition").filter({ hasText: /^6$/ })).toBeVisible();
  await page.keyboard.press("Shift+F11");
  await at(4);
  await expect(stack).toHaveText([/main\s*4/]);
  await expect(variables.getByRole("term").filter({ hasText: /^second$/ })).toBeVisible();
  await expect(variables.getByRole("definition").filter({ hasText: /^12$/ })).toBeVisible();
  await page.keyboard.press("F5");
  await expect(consolePane).toContainText("12");
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
  await expect(stack).toHaveCount(0);
  await consolePane.getByRole("button", { name: "コンソールをクリア" }).click();
  await expect(consolePane).not.toContainText("12");
  await expect(variables.getByRole("term")).toHaveCount(0);
  await expect(variables).toBeInViewport();
});

test("マクロの反映時にインデントと空白を整え、文字列と停止行を維持する", async ({ page }) => {
  const editor = await macroEditor(page);
  const field = editor.getByTestId("script-source");
  await editor.getByTestId("macro-name").fill("整形");
  const raw = 'function main(book:Book):void{\nconst x=1+2;\nif(x>0){\n\tconsole.log("a   b",x);\n}\n}';
  const formatted = 'function main(book: Book): void {\n  const x = 1 + 2;\n  if (x > 0) {\n    console.log("a   b", x);\n  }\n}';
  await field.fill(raw);
  await editor.getByTestId("breakpoint-4").click();
  await expect(field).toHaveValue(raw);
  await editor.getByRole("button", { name: "ブックに反映" }).click();
  await expect(field).toHaveValue(formatted);
  await expect(editor.getByTestId("breakpoint-4")).toHaveAttribute("aria-pressed", "true");
  await expect(editor.getByRole("button", { name: "ブックに反映" })).toBeDisabled();
  await closeMacro(editor);
  await expect((await macroEditor(page)).getByTestId("script-source")).toHaveValue(formatted);
});

test("ライブラリでは保存時に整形し、構文が未完成なら上書きしてもそのまま保持する", async ({ page }) => {
  const editor = await macroEditor(page);
  const field = editor.getByTestId("script-source");
  const library = page.getByRole("dialog", { name: "マクロライブラリ" });
  const open = editor.getByRole("button", { name: "ライブラリ" });
  const save = library.getByRole("button", { name: "保存", exact: true });
  const name = "整形の確認";
  await editor.getByTestId("macro-name").fill(name);
  await field.fill("function main(){\nconsole.log(1+2);\n}");
  await open.click();
  await save.click();
  await expect(library.getByText(name, { exact: true })).toBeVisible();
  await library.getByRole("button", { name: "閉じる" }).click();
  await expect(field).toHaveValue("function main() {\n  console.log(1 + 2);\n}");
  const draft = "function main(){\nconsole.log(1+";
  await field.fill(draft);
  await open.click();
  await save.click();
  await library.getByRole("button", { name: "上書きする" }).click();
  await expect(save).toBeDisabled();
  await library.getByRole("button", { name: "閉じる" }).click();
  await expect(field).toHaveValue(draft);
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
  await library(page).getByRole("button", { name: "キャンセル" }).click();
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
  await runOnBook(editor);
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
  await editor.getByRole("button", { name: "コード補完" }).click();
  await list.getByRole("option", { name: "table", exact: true }).click();
  await expect(source).toHaveValue(start + "table");
  await page.keyboard.type('("');
  await source.press("Control+Space");
  await expect(list.getByRole("option", { name: "売上" })).toBeVisible();
  await source.press("Enter");
  await expect(source).toHaveValue(start + 'table("売上")');
  await page.keyboard.type('").column("金');
  await source.press("Control+Space");
  await expect(list.getByRole("option", { name: "金額" })).toBeVisible();
  await source.press("Tab");
  await expect(source).toHaveValue(start + 'table("売上").column("金額")');
});

test("実行前に構文と型を検査し、修正するとエラーが消える。診断で表は更新しない", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const problems = editor.getByTestId("macro-diagnostics");
  const program = (value: string) => `function main(book: Book): void {
  book.table("売上").column("金額").setValues([${value}, 0]);
}`;
  const bounds = await source.boundingBox();
  await source.fill(program("1 +"));
  await expect(problems).toContainText("TS1109");
  expect(await source.boundingBox()).toEqual(bounds);
  await source.fill(program('"a"'));
  await problems.getByRole("button", { name: /TS2322/ }).click();
  await expect(source).toBeFocused();
  expect(await source.evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd))).toBe('"a"');
  await source.fill(program("42"));
  await expect(problems).toBeHidden();
  expect(await source.boundingBox()).toEqual(bounds);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
});

test("Tab・Shift+Tab・コメント切替は選択した行だけに適用し、末尾の次行は含めない", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const first = "const a = 1;\n  console.log(a);\n";
  const last = "console.log(2);";
  await source.fill(first + last);
  await source.evaluate((field: HTMLTextAreaElement, end) => field.setSelectionRange(0, end), first.length);
  await source.press("Tab");
  await expect(source).toHaveValue("  const a = 1;\n    console.log(a);\n" + last);
  await source.press("Shift+Tab");
  await expect(source).toHaveValue(first + last);
  await source.press("Control+Slash");
  await expect(source).toHaveValue("// const a = 1;\n  // console.log(a);\n" + last);
  await source.press("Control+Slash");
  await expect(source).toHaveValue(first + last);
  await source.press("Control+KeyM");
  await page.keyboard.press("Tab");
  await expect(editor.getByRole("button", { name: "コード補完" })).toBeFocused();
  await expect(source).toHaveValue(first + last);
});

test("波括弧の間で改行すると字下げし、次の行でも字下げを保つ", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  const position = editor.getByTestId("macro-position");
  await source.fill("  if (true) {}");
  await source.press("ArrowLeft");
  await source.press("Enter");
  await expect(source).toHaveValue("  if (true) {\n    \n  }");
  await expect(position).toHaveText("2:5");
  await page.keyboard.type("return;");
  await source.press("Enter");
  await expect(source).toHaveValue("  if (true) {\n    return;\n    \n  }");
  await expect(position).toHaveText("3:5");
});

test("下書きの破棄を取り消すと編集を保持し、確定するとブック内のマクロに戻る", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await editor.getByTestId("macro-name").fill("金額を更新");
  await apply(editor, double);
  const draft = double.replace("n * 2", "n * 3");
  await source.fill(draft);
  const revert = editor.getByRole("button", { name: "元に戻す", exact: true });
  await revert.click();
  await editor.getByRole("button", { name: "キャンセル" }).click();
  await expect(source).toHaveValue(draft);
  await revert.click();
  await editor.getByRole("button", { name: "変更を破棄" }).click();
  await expect(source).toHaveValue(double);
  await expect(editor.getByRole("button", { name: "ブックに反映" })).toBeDisabled();
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
});

test("コード内の検索は表を絞り込まず、Enter と Shift+Enter で折り返し、Esc でコードに戻る", async ({ page }) => {
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await source.fill(double);
  await source.press("Control+f");
  const find = editor.getByTestId("macro-find");
  await expect(find).toBeFocused();
  await find.fill("twice");
  const pos = () => source.evaluate((f: HTMLTextAreaElement) => f.selectionStart);
  await find.press("Enter");
  await expect(editor.locator("mark")).toHaveText("twice");
  expect(await pos()).toBe(double.indexOf("twice"));
  await find.press("Shift+Enter");
  expect(await pos()).toBe(double.lastIndexOf("twice"));
  await find.press("Escape");
  await expect(source).toBeFocused();
  await expect(source).toHaveValue(double);
  await expect(page.locator(".find-bar")).toHaveCount(0);
});

test("マクロのボタン上で表の操作を取り消さず、未反映の保存には案内を出す", async ({ page }) => {
  await clickCell(page, 0, 0, [120, 160]);
  await page.keyboard.type("200");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await source.fill(double);
  await source.press("Control+s");
  await expect(editor.getByRole("alert")).toContainText("ブックに反映");
  await editor.getByRole("button", { name: "最大化" }).click();
  // OS による標準の取り消し操作の違いにかかわらず、入力欄の外だけ既定動作を止める。
  const undo = (target: Locator) => target.evaluate(el => {
    const event = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(await undo(editor.getByRole("button", { name: "最小化" }))).toBe(true);
  expect(await undo(source)).toBe(false);
  await page.keyboard.press("Control+z");
  await expect(source).toHaveValue(double);
  await editor.getByRole("button", { name: "最小化" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
});

test("実行前も停止中も上部のツールバーから操作でき、変数は左、ログは下に表示する", async ({ page }) => {
  const editor = await debugMacro(page);
  const tools = editor.locator(".macro-tools");
  const debug = editor.locator(".macro-debug");
  const command = (name: string) => tools.getByRole("button", { name, exact: true });
  async function checkLayout(commands: string[]) {
    for (const name of [...commands, "ステップオーバー", "ステップイン"]) {
      await expect(command(name)).toBeEnabled();
      await expect(command(name).locator("svg")).toBeInViewport();
    }
    await expect(debug.getByTestId("macro-console")).toBeInViewport();
    const watch = editor.getByTestId("macro-variables");
    await expect(watch).toBeInViewport();
    const sidebar = (await editor.locator(".macro-explorer").boundingBox())!;
    const variables = (await watch.boundingBox())!;
    const bar = (await tools.boundingBox())!;
    const code = (await editor.getByTestId("script-source").boundingBox())!;
    const bottom = (await debug.boundingBox())!;
    expect(sidebar.y + sidebar.height).toBeLessThanOrEqual(variables.y + 1);
    expect(variables.x + variables.width).toBeLessThanOrEqual(code.x);
    expect(bar.y + bar.height).toBeLessThanOrEqual(code.y);
    expect(code.y + code.height).toBeLessThanOrEqual(bottom.y);
  }

  const before = await command("ステップイン").boundingBox();
  await checkLayout(["テスト実行"]);
  await command("ステップイン").click();
  await expect(debug.getByRole("region", { name: "呼び出し履歴" })).toBeInViewport();
  await checkLayout(["再開", "ステップアウト", "中止"]);
  expect(await command("ステップイン").boundingBox()).toEqual(before);
  await command("中止").click();
  await expect(editor.getByRole("alert")).toContainText("中止");
});

test("未使用のモジュール名を自動で付け、名前を入力せずに反映できる", async ({ page }) => {
  const editor = await macroEditor(page);
  const name = editor.getByTestId("macro-name");
  const save = editor.getByRole("button", { name: "ブックに反映" });
  const create = editor.getByRole("button", { name: "新しいモジュール" });
  await expect(name).toHaveValue("Module1");
  await expect(create).toBeEnabled();
  await save.click();
  await editor.getByRole("button", { name: "Module1", exact: true }).waitFor();
  await create.click();
  await expect(name).toHaveValue("Module2");
  await name.fill("module3");
  await save.click();
  await editor.getByRole("button", { name: "module3", exact: true }).waitFor();
  await create.click();
  await expect(name).toHaveValue("Module2");
  await save.click();
  await editor.getByRole("button", { name: "Module2", exact: true }).waitFor();
  await create.click();
  await expect(name).toHaveValue("Module4");
  await closeMacro(editor);
});

test("左の一覧でモジュールを新規作成し、狭い画面では選択欄から同じモジュールを開ける", async ({ page }) => {
  const editor = await macroEditor(page);
  const explorer = editor.locator(".macro-explorer");
  const source = editor.getByTestId("script-source");
  const name = editor.getByTestId("macro-name");
  const first = "金額を倍にする";
  const second = "金額を3倍にする";
  const triple = double.replace("n * 2", "n * 3");
  const create = explorer.getByRole("button", { name: "新しいモジュール" });
  const watch = editor.getByTestId("macro-variables");
  for (const [panel, label, add] of [
    [explorer, "モジュール", create],
    [watch, "変数ウォッチ", watch.getByRole("button", { name: "ウォッチに追加", exact: true })],
  ] as const) {
    const heading = panel.getByRole("heading", { name: label, exact: true });
    await expect(add).toBeInViewport();
    const title = (await heading.boundingBox())!;
    const plus = (await add.boundingBox())!;
    expect(plus.x).toBeGreaterThanOrEqual(title.x + title.width);
    expect(Math.abs(plus.y + plus.height / 2 - title.y - title.height / 2)).toBeLessThan(1);
  }
  const left = (await explorer.boundingBox())!;
  expect(left.x + left.width).toBeLessThanOrEqual((await source.boundingBox())!.x);

  await name.fill(first);
  await apply(editor, double);
  await create.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Module1");
  const saved = explorer.getByRole("button", { name: first });
  await name.fill(second);
  await source.fill(triple);
  await expect(saved).toBeDisabled();
  await editor.getByRole("button", { name: "ブックに反映" }).click();
  await expect(explorer.getByRole("button", { name: second })).toBeVisible();
  await saved.click();
  await expect(name).toHaveValue(first);
  await expect(source).toHaveValue(double);

  await page.setViewportSize({ width: 560, height: 720 });
  await expect(explorer).toBeHidden();
  await expect(editor.getByTestId("macro-variables")).toBeInViewport();
  const select = editor.getByRole("combobox", { name: "モジュールを選択" });
  await expect(select).toBeVisible();
  await select.selectOption({ label: second });
  await expect(name).toHaveValue(second);
  await expect(source).toHaveValue(triple);
  await expect.poll(() => cellText(page, 0, 0)).toBe("129");
});
