import { expect, test, type Page } from "../fixtures";
import { readFileSync } from "node:fs";
import { ZipReader } from "../../../src/engine/io/zip";
import { SMALL_CSV, cellText, clickCell, columnText, csv, expectColumnName, newBookTab, importCsv, openApp, activeTable, downloadAs, nameBookIfAsked, ribbonButton } from "../helpers";

const W = [120, 160, 160, 120];

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

/** 「開く」でファイルを選ぶ */
async function openFromFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await (await ribbonButton(page, "開く")).click();
  await (await chooser).setFiles(file);
}

test("「ダウンロード」で .bluut をダウンロードすると保存済みになり、「開く」からそのファイルを開ける", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("仙台");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");

  // マウスを当てると形式のメニューが出る。Bluut 形式は「保存」と同じ
  const download = await downloadAs(page, "Bluut");
  expect(download.suggestedFilename()).toBe("sales-small.bluut");
  await expect(page.getByTestId("notice")).toHaveText("「sales-small.bluut」をダウンロードしました。ブラウザのダウンロードの一覧で、保存できたかを確かめてください");
  await expect(page.getByTestId("save-status")).toHaveText("保存済み");
  const saved = await download.path();

  // 開き直してから、保存したファイルを開く
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await openFromFile(page, { name: "12月の売上.bluut", mimeType: "application/zip", buffer: readFileSync(saved) });
  // ファイルの名前がブックの名前になる
  await expect(page.getByTestId("book-name")).toHaveText("12月の売上");
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await expect(activeTable(page)).toHaveText("sales-small");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  expect(await cellText(page, 0, 3)).toBe("9600");
  // 開いただけなので、元に戻す操作はない
  await expect((await ribbonButton(page, "元に戻す"))).toBeDisabled();
});

test("「ダウンロード」で CSV を選ぶと、開いているテーブルだけを元の値で書き出す。読み込み直すと同じ値に戻る", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await (await ribbonButton(page, "ダウンロード")).hover();
  await expect(page.getByRole("menu", { name: "ダウンロードする形式" })).toContainText("開いているテーブル「sales-small」の値だけを、カンマ区切りで保存します");
  const download = await downloadAs(page, "CSV");
  expect(download.suggestedFilename()).toBe("sales-small.csv");
  await expect(page.getByTestId("notice")).toHaveText("「sales-small.csv」をダウンロードしました");

  const bytes = readFileSync(await download.path());
  // BOM 付き UTF-8・CRLF。金額は桁区切りなしの元の値
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = bytes.subarray(3).toString("utf-8");
  const lines = text.split("\r\n");
  expect(lines[0]).toBe(readFileSync(SMALL_CSV, "utf-8").split(/\r?\n/)[0]);
  expect(lines).toHaveLength(7);
  expect(text).toContain("9600");
  expect(text).not.toContain("9,600");
  // CSV・Excel 形式にしただけでは、保存の状態は変わらない
  await expect(page.getByTestId("save-status")).toBeEmpty();

  // 書き出した CSV を開き直すと、同じ表になる
  await openFromFile(page, { name: "戻し.csv", mimeType: "text/csv", buffer: bytes });
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9600");
});

test("「ダウンロード」にフォーカスを移すとメニューが出て、キーボードで TSV を選べる。Esc でボタンへ戻る", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  const button = await ribbonButton(page, "ダウンロード");
  const menu = page.getByRole("menu", { name: "ダウンロードする形式" });
  await button.focus();
  await expect(menu).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Bluut 形式/, /^Excel 形式/, /^CSV 形式/, /^TSV 形式/]);

  // ↓ でメニューへ。Esc でボタンへ戻り、メニューは閉じる
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();

  // ↓↓↓↓ で TSV、Enter でダウンロード
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: /^TSV/ })).toBeFocused();
  const downloading = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("sales-small.tsv");
  await expect(menu).toBeHidden();
  const text = readFileSync(await download.path()).subarray(3).toString("utf-8");
  expect(text.split("\r\n")[0]).toBe(readFileSync(SMALL_CSV, "utf-8").split(/\r?\n/)[0]!.replaceAll(",", "\t"));
  expect(text).toContain("\t9600\r\n");

  // ダウンロードした TSV は「開く」から開き直せる
  await openFromFile(page, { name: "戻し.tsv", mimeType: "text/tab-separated-values", buffer: readFileSync(await download.path()) });
  await expect(page.getByTestId("book-name")).toHaveText("戻し");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9600");

  // フォーカスを外すと閉じる。⌥⌘S（Ctrl+Alt+S）でも開いて最初の項目へ移る
  await page.getByRole("tab", { name: "操作" }).click();
  await page.keyboard.press("ControlOrMeta+Alt+KeyS");
  await expect(page.getByRole("tab", { name: "ファイル" })).toHaveAttribute("aria-selected", "true");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

for (const key of ["ControlOrMeta+Shift+KeyS", "ControlOrMeta+Alt+KeyS"]) {
  test(`直接保存できない環境でリボンを隠しても、${key} で形式を選んでダウンロードできる`, async ({ page }) => {
    await importCsv(page, SMALL_CSV);
    await page.getByRole("tab", { name: "操作" }).click();
    await page.getByRole("button", { name: "リボンを隠す" }).click();
    await expect(page.getByRole("tabpanel", { name: "操作" })).toBeHidden();

    await page.keyboard.press(key);
    const menu = page.getByRole("menu", { name: "ダウンロードする形式" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /^Bluut 形式/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: /^CSV 形式/ })).toBeFocused();
    const downloading = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    expect((await downloading).suggestedFilename()).toBe("sales-small.csv");
    await expect(menu).toBeHidden();
    await expect(page.getByRole("tabpanel", { name: "ファイル" })).toBeHidden();
    await expect(page.getByRole("button", { name: "リボンを表示" })).toHaveAttribute("aria-expanded", "false");
  });
}

test("Excel 形式でダウンロードすると、テーブルごとのシートに Excel のテーブルを作る。使えない名前は変えて知らせる", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  const download = await downloadAs(page, "Excel");
  expect(download.suggestedFilename()).toBe("sales-small.xlsx");
  await expect(page.getByTestId("notice")).toHaveText(
    "「sales-small.xlsx」をダウンロードしました。Excel で使えない名前は、Excel の中だけ変えています：テーブル名「sales-small」→「sales_small」",
  );
  const zip = await ZipReader.open(new Blob([readFileSync(await download.path())]));
  const read = async (name: string) => new TextDecoder().decode(await zip.read(name));
  expect(await read("xl/workbook.xml")).toContain('<sheet name="sales-small" sheetId="1" r:id="rId1"/>');
  const table = await read("xl/tables/table1.xml");
  expect(table).toContain('displayName="sales_small" ref="A1:D6"');
  expect(await read("xl/worksheets/sheet1.xml")).toMatch(/<row r="2">(?:(?!<\/row>).)*<c s="\d+"><v>9600<\/v><\/c><\/row>/);
  // CSV・Excel 形式にしただけでは、保存の状態は変わらない
  await expect(page.getByTestId("save-status")).toBeEmpty();
});

test("「開く」から CSV を選ぶと新しいブックとして開く。今のブックの変更は先に聞く", async ({ page }) => {
  await clickCell(page, 0, 0, [120]);
  await page.keyboard.type("メモ");
  await page.keyboard.press("Enter");

  await openFromFile(page, SMALL_CSV);
  const ask = page.getByRole("dialog", { name: "保存していない変更があります" });
  // 保存する：今のブックを .bluut でダウンロードしてから開く
  const downloading = page.waitForEvent("download");
  await ask.getByRole("button", { name: "保存する" }).click();
  expect((await nameBookIfAsked(page, downloading)).suggestedFilename()).toBe("Book.bluut");

  await expect(page.getByTestId("book-name")).toHaveText("sales-small");
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/sales-small$/]);
  await expect(page.getByTestId("save-status")).toBeEmpty();

});

test("開けないファイルは、理由と選べるファイルを示す", async ({ page }) => {
  await openFromFile(page, { name: "メモ.txt.docx", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText(
    "「メモ.txt.docx」は開けません。.bluut・.xlsx・.xls・.csv・.tsv のどれかのファイルを選んでください",
  );

  await openFromFile(page, { name: "壊れた.bluut", mimeType: "application/zip", buffer: Buffer.from("これは ZIP ではない") });
  await expect(page.getByRole("alert")).toContainText("「壊れた.bluut」を開けませんでした。Bluut のファイルとして読めません");
  await expect(page.getByTestId("book-name")).toHaveCount(0);
});

test("Bluutの範囲を別のCSVに貼り付けて書き出すと、引用符や改行を含む値と既存行が残る", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const tsv = '001\t"東京, ""本店"""\n002\t"上段\n下段"';
  await page.evaluate((text) => navigator.clipboard.writeText(text), tsv);
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await page.evaluate(() => navigator.clipboard.writeText("コピー前"));
  await clickCell(page, 0, 0);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(tsv);

  const target = await newBookTab(page);
  await importCsv(target, csv("転記先.csv", "番号,備考\r\n000,既存\r\n"));
  await clickCell(target, 1, 0);
  await target.keyboard.press("ControlOrMeta+v");
  await expect(target.getByTestId("table-size")).toHaveText("3行 × 2列");
  const file = await downloadAs(target, "CSV");
  const bytes = readFileSync(await file.path());
  expect(bytes.toString("utf8").replaceAll("\r\n", "\n")).toBe(
    '\uFEFF番号,備考\n000,既存\n001,"東京, ""本店"""\n002,"上段\n下段"\n',
  );
  await openApp(target);
  await importCsv(target, { name: "再読込.csv", mimeType: "text/csv", buffer: bytes });
  await expect(target.getByTestId("table-size")).toHaveText("3行 × 2列");
  await expect.poll(() => cellText(target, 1, 1)).toBe('東京, "本店"');
  await expect.poll(() => cellText(target, 2, 1)).toBe("上段\n下段");
});

test("CSVをセルに貼ると見出しも通常の行になり、後から列名にして元に戻せる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const text = '番号,備考,個数\r\n001,"東京, ""本店""",3\r\n002,"上段\n下段",\r\n003,,5\r\n';
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+v");
  const size = page.getByTestId("table-size");
  await expect(size).toHaveText("4行 × 3列");
  await expectColumnName(page, 0, "列1");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["番号", "001", "002", "003"]);
  await expect.poll(() => columnText(page, 1, 4)).toEqual(["備考", '東京, "本店"', "上段\n下段", ""]);
  await expect.poll(() => columnText(page, 2, 4)).toEqual(["個数", "3", "", "5"]);

  await (await ribbonButton(page, "1行目を見出しにする")).click();
  await expect(size).toHaveText("3行 × 3列");
  await expectColumnName(page, 0, "番号");
  await expect.poll(() => cellText(page, 0, 0)).toBe("001");
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(size).toHaveText("4行 × 3列");
  await expectColumnName(page, 0, "列1");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["番号", "001", "002", "003"]);
});
