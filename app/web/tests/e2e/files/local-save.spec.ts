import { expect, test, type Page } from "../fixtures";
import { importCsv, previewCsv } from "../../../src/engine/io/csv/csvLoader";
import { writeXlsx } from "../../../src/engine/io/excel/xlsx";
import { readXlsx } from "../../../src/engine/io/excel/xlsxReader";
import { defaultContext } from "../../../src/engine/types/values";
import { Workbook } from "../../../src/engine/workbook";
import { readBluutInto, writeBluut } from "../../../src/engine/io/bluut/codec";
import { macroBook } from "../../../src/macro/api";
import { activeTable, cellText, clickCell, csv, openApp, historyItem, ribbonButton, selection, startFormulaColumn, waitForGridDrawn } from "../helpers";
import { type FakeFs, fs, setFs, fileText, installFakeFs, launchFile, changeOutside, waitForWrite, finishWrite } from "./fakeFs";

/** ファイル（内容は文字かバイト）を置き、「開く」で選ぶ */
async function openLocalFile(page: Page, name: string, content: string | Buffer) {
  const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  await page.evaluate(
    ({ name, bytes }) => {
      const fs = (window as unknown as { __fs: FakeFs }).__fs;
      fs.files[name] = { bytes, lastModified: 500 };
      fs.nextOpen = name;
    },
    { name, bytes: [...data] },
  );
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByTestId("save-target")).toHaveText(name);
  await waitForGridDrawn(page);
  // 開いたあと、表にフォーカスが移ってから打つ（移る前に打つと、入力が別のセルに入ることがある）
  await expect(page.getByTestId("cell-editor")).toBeFocused();
}

/** 左上のセルに入力する（選んでいるのは左上のセル。入力したあと左上に戻す） */
async function typeFirstCell(page: Page, value: string) {
  const editor = page.getByTestId("cell-editor");
  await editor.focus();
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  // 確定し終える（入力欄が入力していない状態に戻る）まで待ってから、次のキーを押す
  await expect(editor).toHaveClass(/\bidle\b/);
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  await page.keyboard.press("ArrowUp");
}

async function savedBook(page: Page, name: string) {
  const book = new Workbook(defaultContext);
  const file = (await fs(page)).files[name]!;
  await readBluutInto(book, new Blob([new Uint8Array(file.bytes)]));
  return book;
}

const status = (page: Page) => page.getByTestId("save-status");

test.beforeEach(async ({ page }) => {
  await page.clock.install();
  await installFakeFs(page);
  await openApp(page, { fileSave: true });
});

test("新しいブックは、初めの保存で保存先を選び、次からはそのファイルに上書きする。ダウンロードは出ない", async ({ page }) => {
  await page.getByRole("tab", { name: "ファイル" }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: "ダウンロード" })).toHaveCount(0);
  await expect(await ribbonButton(page, "名前を付けて保存")).toHaveAttribute("title", /^(⇧⌘S|Ctrl\+Shift\+S)$/);
  await expect(page.getByTestId("save-target")).toHaveCount(0);

  await typeFirstCell(page, "1200");
  // キャンセルしたら何もしない
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await fs(page)).savePickers.length).toBe(1);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");

  await setFs(page, { nextSave: "売上.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("「売上.bluut」に保存しました")).toBeVisible();
  const pickers = (await fs(page)).savePickers;
  expect(pickers.at(-1)).toEqual({ suggestedName: expect.stringMatching(/\.bluut$/), first: ".bluut" });
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("book-name")).toHaveText("売上");
  await expect(page.getByTestId("save-target")).toHaveText("売上.bluut");
  const first = (await fs(page)).files["売上.bluut"]!;

  // 2回目からは選ばずに上書きする（Bluut 形式なので確かめない）
  await typeFirstCell(page, "1500");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect((await fs(page)).savePickers).toHaveLength(2);
  expect((await fs(page)).files["売上.bluut"]!.lastModified).toBeGreaterThan(first.lastModified);
});

test("書き込みに失敗したら空行と空列を残し、保存し直せたら画面とファイルから空行と空列を除く", async ({ page }) => {
  await typeFirstCell(page, "100");
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 1列");
  await page.keyboard.press("ControlOrMeta+Alt+KeyR");
  const size = page.getByTestId("table-size");
  await expect(size).toHaveText("2行 × 2列");
  await setFs(page, { nextSave: "空行.bluut", failWrite: true });
  await (await ribbonButton(page, "保存")).click();
  await expect(page.getByRole("alert")).toContainText("空行.bluut");
  await expect(size).toHaveText("2行 × 2列");

  await setFs(page, { nextSave: "空行.bluut", failWrite: false });
  await (await ribbonButton(page, "保存")).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("error")).toBeHidden();
  await expect(size).toHaveText("1行 × 1列");
  const saved = (await savedBook(page, "空行.bluut")).tables[0]!;
  expect(saved.rowCount).toBe(1);
  expect(saved.columns).toHaveLength(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(size).toHaveText("2行 × 2列");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(size).toHaveText("1行 × 1列");
  await expect.poll(() => cellText(page, 0, 0)).toBe("100");
});

test("書き込み中に全文を書き始めたら、保存が済んでも書き込み先の行をずらさない", async ({ page }) => {
  await typeFirstCell(page, "東京");
  await expect.poll(() => selection(page)).toMatchObject({ anchor: { row: 0, col: 0 } });
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyA");
  const size = page.getByTestId("table-size");
  await expect(size).toHaveText("2行 × 1列");
  await expect.poll(() => cellText(page, 1, 0)).toBe("東京");
  await clickCell(page, 1, 0);
  await expect.poll(() => selection(page)).toMatchObject({ anchor: { row: 1, col: 0 } });
  await setFs(page, { nextSave: "全文.bluut", holdWrite: true });
  await (await ribbonButton(page, "保存")).click();
  await waitForWrite(page);
  await page.getByTestId("panel-expand").click();
  await page.getByTestId("text-panel-toggle").click();
  const input = page.getByTestId("text-panel-input");
  await expect(input).toHaveValue("東京");
  await input.fill("大阪");
  await finishWrite(page);

  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(size).toHaveText("2行 × 1列");
  await expect(input).toHaveValue("大阪");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("大阪");
  await (await ribbonButton(page, "保存")).click();
  await expect(size).toHaveText("1行 × 1列");
  expect((await savedBook(page, "全文.bluut")).tables[0]!.readRows(0, 1)).toEqual([["大阪"]]);
});

test("開いた直後の通常保存は書き込まず、名前を付けて保存ではコピーを作れる", async ({ page }) => {
  await openLocalFile(page, "売上.bluut", Buffer.from(await twoTableBook(1200)));
  await page.keyboard.press("ControlOrMeta+s");
  await (await ribbonButton(page, "保存")).click();
  await setFs(page, { nextSave: "別名.bluut" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByTestId("save-target")).toHaveText("別名.bluut");
  const result = await fs(page);
  expect(result.openPickerId).toBe("bluut-open");
  expect(result.writes).toBe(1);
  expect(result.files["売上.bluut"]!.lastModified).toBe(500);
  expect((await savedBook(page, "別名.bluut")).tables).toHaveLength(2);
});

test("開いた CSV には、初めの1回だけ確かめてから上書きする。ほかで書き換えられていたら確かめる", async ({ page }) => {
  await openLocalFile(page, "売上.csv", "支店,金額\n東京,1200\n大阪,300\n");
  await expect(page.getByTestId("save-target")).toHaveText("売上.csv");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  // 開いた直後の保存では、上書きを確認せず元の改行と文字コードを保つ。
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await fs(page)).files["売上.csv"]!.lastModified).toBe(500);
  await typeFirstCell(page, "福岡");

  // 初めての上書き：値だけになることを確かめる。やめたら書かない
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「売上.csv」に上書き保存" });
  await expect(confirm).toContainText("値だけを書きます");
  await confirm.getByRole("button", { name: "キャンセル" }).click();
  expect(await fileText(page, "売上.csv")).toBe("支店,金額\n東京,1200\n大阪,300\n");

  await page.keyboard.press("ControlOrMeta+s");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(page.getByText("「売上.csv」に保存しました")).toBeVisible();
  expect(await fileText(page, "売上.csv")).toBe("﻿支店,金額\r\n福岡,1200\r\n大阪,300\r\n");
  expect((await fs(page)).savePickers).toHaveLength(0);

  // 2回目は確かめない
  await typeFirstCell(page, "札幌");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect(await fileText(page, "売上.csv")).toContain("札幌,");

  // ほかのアプリで書き換えられた
  await page.evaluate(() => {
    (window as unknown as { __fs: FakeFs }).__fs.files["売上.csv"]!.lastModified = 99_999_999;
  });
  await typeFirstCell(page, "那覇");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(confirm).toContainText("ほかのアプリなどで書き換えられています");
  await confirm.getByRole("button", { name: "キャンセル" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  expect(await fileText(page, "売上.csv")).toContain("札幌,");
  await page.keyboard.press("ControlOrMeta+s");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect(await fileText(page, "売上.csv")).toContain("那覇,");
});

test("複数テーブルのCSV保存エラーは別名保存のキャンセル後も残り、Bluut形式で保存できると消える", async ({ page }) => {
  await openLocalFile(page, "売上.csv", "支店,金額\n東京,1200\n");
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
  await waitForGridDrawn(page);
  await typeFirstCell(page, "1");
  // 推奨形式を変更して CSV を明示的に選んでも、片方の表だけを保存しない。
  await setFs(page, { nextSave: "別名.csv" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await page.getByRole("dialog", { name: "「別名.csv」に保存" }).getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByTestId("error")).toContainText("CSV のファイルに入るのはテーブル1つだけですが、今は2つあります");
  expect((await fs(page)).files["別名.csv"]).toBeUndefined();
  await setFs(page, { nextSave: null });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect.poll(async () => (await fs(page)).savePickers.length).toBe(2);
  await expect(page.getByTestId("error")).toContainText("CSV のファイルに入るのはテーブル1つだけ");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");

  await setFs(page, { nextSave: "売上.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("error")).toBeHidden();
  const book = await savedBook(page, "売上.bluut");
  expect(book.tables.map(t => t.readRows(0, 1)[0]![0])).toEqual(["東京", "1"]);
});

test("CSV に表を取り込んで保存すると Bluut 形式を提案し、キャンセルや Excel 形式での保存でも元の CSV を守る", async ({ page }) => {
  const original = "支店,金額\n東京,1200\n";
  await openLocalFile(page, "売上.csv", original);
  await page.getByTestId("import-file-input").setInputFiles(csv("担当.csv", "氏名\n田中\n"));
  // 未保存の通知は列幅の調整より先に届く。取り込んだ表が画面に反映されてから保存する。
  await expect(activeTable(page)).toHaveText("担当");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await fs(page)).savePickers).toEqual([{ suggestedName: "売上.bluut", first: ".bluut" }]);
  await expect(page.getByTestId("save-target")).toHaveText("売上.csv");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  expect(await fileText(page, "売上.csv")).toBe(original);
  await setFs(page, { nextSave: "売上.xlsx" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByText("「売上.xlsx」に保存しました")).toBeVisible();
  expect((await fs(page)).savePickers.at(-1)).toEqual({ suggestedName: "売上.bluut", first: ".bluut" });
  expect(await fileText(page, "売上.csv")).toBe(original);
  expect((await fs(page)).files["売上.xlsx"]!.bytes.slice(0, 2)).toEqual([0x50, 0x4b]);
  await expect(page.getByTestId("save-target")).toHaveText("売上.xlsx");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("error")).toBeHidden();

  // 保存できない拡張子は理由を出す
  await setFs(page, { nextSave: "売上.txt" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByTestId("error")).toContainText("「売上.txt」には保存できません");
});

test("Excel 形式で開いたファイルは Excel 形式で上書きし、開き直すと同じ値が出る", async ({ page }) => {
  await openLocalFile(page, "売上.csv", "支店,金額\n東京,1200\n");
  await setFs(page, { nextSave: "売上.xlsx" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByText("「売上.xlsx」に保存しました")).toBeVisible();

  await setFs(page, { nextOpen: "売上.xlsx" });
  await (await ribbonButton(page, "開く")).click();
  // 保存先と表の値が同じため、直前の保存通知が消えた時点で切り替えを確認する。
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await waitForGridDrawn(page);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await typeFirstCell(page, "大阪");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「売上.xlsx」に上書き保存" });
  await expect(confirm).toContainText("数式・セルの色や罫線・グラフ・コメント");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  await (await ribbonButton(page, "開く")).click();
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("大阪");
});

test("選ぶ画面を使わずに開いたファイルは、初めの保存で場所を選ぶ", async ({ page }) => {
  // 選ぶ画面を使わない（ファイルの場所がない）
  await page.getByTestId("open-file-input").setInputFiles({ name: "古い.csv", mimeType: "text/csv", buffer: Buffer.from("a\n1\n") });
  await expect(page.getByTestId("book-name")).toHaveText("古い");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1");
  await expect(page.getByTestId("save-target")).toHaveCount(0);
  await typeFirstCell(page, "2");
  await page.keyboard.press("ControlOrMeta+s");
  // 場所がわからないので選んでもらう（初めは開いたときの形式）
  await expect.poll(async () => (await fs(page)).savePickers.at(-1)).toEqual({ suggestedName: "古い.csv", first: ".csv" });
});

test("ヘルプには、手元のファイルに保存することを書き、ダウンロードのショートカットキーは出さない", async ({ page }) => {
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  await ribbon.getByRole("button", { name: "Bluut について" }).click();
  const about = page.getByRole("dialog", { name: "Bluut について" });
  await expect(about.getByRole("link", { name: "ハンドブック" })).toBeVisible();
  await about.getByRole("button", { name: "閉じる" }).click();
  await ribbon.getByRole("button", { name: "ショートカットキー" }).click();
  const keys = page.getByRole("dialog", { name: "ショートカットキー" });
  await expect(keys).toContainText("名前を付けて保存");
  await expect(keys).not.toContainText("ダウンロード");
});

/** 本文のフォントを決めた .xlsx（ほかの Excel で作ったファイルの代わり） */
async function xlsxWithFont(font: { name: string; size: number }): Promise<Buffer> {
  const ctx = defaultContext();
  const blob = new Blob(["支店,金額\n東京,1200\n"]);
  const specs = (await previewCsv(blob, ctx)).columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
  const { table } = await importCsv(blob, specs, { id: "t1", name: "売上", ctx });
  const { file } = await writeXlsx([table], { font });
  return Buffer.from(await file.arrayBuffer());
}

const fontOf = async (page: Page, name: string) => (await readXlsx(new Blob([new Uint8Array((await fs(page)).files[name]!.bytes)]))).font;

test("ほかのフォントの Excel のファイルに上書きするときは、等幅の BIZ UDゴシックに変えることを知らせて変える", async ({ page }) => {
  await openLocalFile(page, "游.xlsx", await xlsxWithFont({ name: "游ゴシック", size: 10 }));
  await typeFirstCell(page, "大阪");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「游.xlsx」に上書き保存" });
  await expect(confirm).toContainText("本文のフォントは、元の「游ゴシック」から BIZ UDゴシック に変えます。BIZ UDゴシック は等幅なので、英字と数字の混ざったコードでも桁がずれません");
  await expect(confirm.getByRole("button")).toHaveText(["キャンセル", "上書き保存"]);
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect(await fontOf(page, "游.xlsx")).toMatchObject({ name: "BIZ UDゴシック", size: 11 });

  // 元から BIZ UDゴシックなら、フォントのことは書かない
  await openLocalFile(page, "BIZ.xlsx", await xlsxWithFont({ name: "BIZ UDゴシック", size: 11 }));
  await typeFirstCell(page, "福岡");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm2 = page.getByRole("dialog", { name: "「BIZ.xlsx」に上書き保存" });
  await expect(confirm2).toContainText("Bluut が読まなかったものは消えます");
  await expect(confirm2).not.toContainText("本文のフォントは");
  await confirm2.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
});

test("保存は裏で行い、保存中も入力できる。表の真ん中には何も出さずヘッダーに「保存中…」と出し、保存中にもう一度押すと終わってから1回だけ続けて保存する", async ({ page }) => {
  await typeFirstCell(page, "1");
  const busy = page.getByText(/に保存しています…/);
  // 新しいブックの初めの保存（保存先を選ぶ）も同じ：すぐ終われば真ん中の表示は出さない
  await setFs(page, { nextSave: "裏.bluut", holdWrite: true });
  await page.keyboard.press("ControlOrMeta+s");
  await waitForWrite(page);
  await expect(status(page)).toHaveText("保存中…");
  await expect(busy).toHaveCount(0);
  await finishWrite(page);
  await expect(page.getByText("「裏.bluut」に保存しました")).toBeVisible();
  await expect(busy).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // すぐ終わる保存：表を覆う表示は出さず、ヘッダーだけ「保存中…」
  await typeFirstCell(page, "2");
  await setFs(page, { holdWrite: true });
  await page.keyboard.press("ControlOrMeta+s");
  await waitForWrite(page);
  await expect(status(page)).toHaveText("保存中…");
  // 保存中も入力できる。その入力は今回の保存には入らず、終わったら「保存していない変更があります」
  const editor = page.getByTestId("cell-editor");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveClass(/\bidle\b/);
  await expect(busy).toHaveCount(0);
  await finishWrite(page);
  await expect(page.getByText("「裏.bluut」に保存しました")).toBeVisible();
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await expect(busy).toHaveCount(0);
  expect(await cellText(page, 1, 0)).toBe("3");
  const before = (await savedBook(page, "裏.bluut")).tables[0]!;
  expect(before.rowCount).toBe(1);
  expect(before.readRows(0, 1)).toEqual([["2"]]);

  // 時間のかかる保存：0.5秒を過ぎても表の真ん中には出さず、ヘッダーの「保存中…」のまま。保存中に何回押しても、終わってから1回だけ続けて保存する
  await setFs(page, { holdWrite: true, writes: 0 });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText(/^保存中…/);
  await waitForWrite(page);
  await page.clock.fastForward(800);
  await expect(status(page)).toHaveText(/^保存中…/);
  await expect(busy).toHaveCount(0);
  await finishWrite(page);
  await expect(page.getByText("「裏.bluut」に保存しました")).toBeVisible({ timeout: 5000 });
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const after = (await savedBook(page, "裏.bluut")).tables[0]!;
  expect(after.rowCount).toBe(2);
  expect(after.readRows(0, 2)).toEqual([["2", "3"]]);

  await setFs(page, { holdWrite: true, writes: 0 });
  await clickCell(page, 0, 0);
  await typeFirstCell(page, "4");
  await page.keyboard.press("ControlOrMeta+s");
  await waitForWrite(page);
  // 1回目に含まれなかった変更があるときだけ、続けて保存する。
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveClass(/\bidle\b/);
  await page.keyboard.press("ControlOrMeta+s");
  await page.keyboard.press("ControlOrMeta+s");
  await finishWrite(page);
  await expect.poll(async () => (await fs(page)).writes, { timeout: 5000 }).toBe(2);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await page.clock.fastForward(500);
  expect((await fs(page)).writes).toBe(2);
  expect((await savedBook(page, "裏.bluut")).tables[0]!.readRows(0, 2)).toEqual([["5", "3"]]);
});

test("裏で保存しているあいだは、ほかのファイルを開かずに理由を出す", async ({ page }) => {
  await typeFirstCell(page, "1");
  await setFs(page, { nextSave: "裏.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await typeFirstCell(page, "2");
  await setFs(page, { holdWrite: true, nextOpen: "裏.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await waitForWrite(page);
  await expect(status(page)).toHaveText("保存中…");
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByTestId("error")).toContainText("保存しているところです。保存が終わってから、もう一度開いてください");
  await finishWrite(page);
  await expect(status(page)).toHaveAttribute("data-status", "saved", { timeout: 5000 });
  await expect(page.getByTestId("error")).toContainText("保存が終わってから、もう一度開いてください");
});

test("読み込み直す前に「保存する」を選び、保存しているあいだに値を変えたら、読み込み直さずに知らせる。もう一度保存すれば読み込み直す", async ({ page }) => {
  await typeFirstCell(page, "1");
  await setFs(page, { nextSave: "裏.bluut", holdWrite: true });
  // ページの印。読み込み直すと消える
  await page.evaluate(() => ((window as unknown as { __before?: boolean }).__before = true));
  await page.keyboard.press("ControlOrMeta+r");
  await page.getByRole("dialog").getByRole("button", { name: "保存する" }).click();
  await waitForWrite(page);
  await expect(status(page)).toHaveText("保存中…");
  const editor = page.getByTestId("cell-editor");
  await editor.focus();
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("2");
  await finishWrite(page);
  await expect(page.getByTestId("error")).toContainText("保存しているあいだに加えた変更は、まだ保存していません", { timeout: 5000 });
  expect(await page.evaluate(() => (window as unknown as { __before?: boolean }).__before)).toBe(true);
  expect(await cellText(page, 0, 0)).toBe("2");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");

  await page.keyboard.press("ControlOrMeta+r");
  const reloaded = page.waitForEvent("load");
  await page.getByRole("dialog").getByRole("button", { name: "保存する" }).click();
  await reloaded;
  expect(await page.evaluate(() => (window as unknown as { __before?: boolean }).__before)).toBeUndefined();
});

test("確定を待たずに ⌘S を押しても、確定し終えてから保存する（「型に合わない」とは出さない）", async ({ page }) => {
  await setFs(page, { nextSave: "速い.bluut" });
  const editor = page.getByTestId("cell-editor");
  await editor.focus();
  // Enter の確定がエンジンから返ってくる前に ⌘S を押す
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("「速い.bluut」に保存しました")).toBeVisible();
  await expect(page.getByTestId("error")).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  // 入力中のまま ⌘S を押したときも、確定してから保存する
  await page.keyboard.type("1500");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("error")).toHaveCount(0);
  await expect.poll(() => cellText(page, 1, 0)).toBe("1500");
  await expect.poll(async () => (await fs(page)).writes).toBe(2);
  expect((await savedBook(page, "速い.bluut")).tables[0]!.readRows(0, 2)).toEqual([["1200", "1500"]]);
});

test("インストールしたアプリで .bluut をダブルクリックして開くと（file_handlers）、そのファイルを開き、⌘S でそのファイルに上書きする", async ({ page, request }) => {
  const manifest = (await (await request.get("/manifest.webmanifest")).json()) as {
    file_handlers: { accept: Record<string, string[]>; icons?: { src: string; sizes: string }[] }[];
    launch_handler: { client_mode: string };
  };
  // .bluut のほかに、CSV・TSV・Excel も Bluut で開ける
  expect(manifest.file_handlers.map((h) => Object.values(h.accept).flat())).toEqual([[".bluut"], [".csv", ".tsv", ".xlsx", ".xlsm", ".xls"]]);
  // CSV・Excel にはアイコンを付けない（Bluut を既定のアプリにしても、Excel のファイルのアイコンを変えない）
  expect(manifest.file_handlers[1]!.icons).toBeUndefined();
  // ファイルのアイコン（右上を折り返した書類にアジサイ。アプリのアイコンとは別）
  const icons = manifest.file_handlers[0]!.icons!;
  expect(icons.map((i) => i.sizes)).toEqual(["256x256", "512x512"]);
  for (const icon of icons) expect((await request.get(`/${icon.src}`)).ok()).toBe(true);
  // ダブルクリックのたびに新しい窓で開く（開いている窓のブックを入れ替えない）
  expect(manifest.launch_handler.client_mode).toBe("navigate-new");

  // 開くファイルを作る
  await typeFirstCell(page, "1200");
  await setFs(page, { nextSave: "見積.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const saved = (await fs(page)).files["見積.bluut"]!;

  await launchFile(page, "見積.bluut", saved);
  await expect(page.getByTestId("book-name")).toHaveText("見積");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1200");

  // 開いたファイルに、選ばずに上書きする
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await typeFirstCell(page, "1500");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("「見積.bluut」に保存しました")).toBeVisible();
  expect((await fs(page)).savePickers).toEqual([]);
  expect((await fs(page)).files["見積.bluut"]!.lastModified).toBeGreaterThan(500);
});

test("インストールしたアプリで CSV をダブルクリックして開くと、そのファイルを開き、⌘S で初めの1回だけ確かめてから上書きする", async ({ page }) => {
  await launchFile(page, "売上.csv", { bytes: [...Buffer.from("支店,金額\n東京,1200\n")], lastModified: 1 });
  await expect.poll(() => cellText(page, 0, 1)).toBe("1200");

  await typeFirstCell(page, "福岡");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「売上.csv」に上書き保存" });
  await expect(confirm).toContainText("値だけを書きます");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(page.getByText("「売上.csv」に保存しました")).toBeVisible();
  expect(await fileText(page, "売上.csv")).toBe("\uFEFF支店,金額\r\n福岡,1200\r\n");
  expect((await fs(page)).savePickers).toHaveLength(0);
});

/** 2つの表（売上・顧客）の .bluut を作る。売上の1行目の金額を amount にする */
async function twoTableBook(amount: number): Promise<number[]> {
  const wb = new Workbook(defaultContext);
  const book = macroBook(wb);
  const sales = book.addTable("売上", [{ name: "金額", type: "number" }]);
  sales.addRows(2);
  sales.column("金額").setValues([amount, 300]);
  const customers = book.addTable("顧客", [{ name: "名前", type: "text" }]);
  customers.addRows(1);
  customers.column("名前").setValues(["山田"]);
  return [...new Uint8Array(await (await writeBluut(wb)).arrayBuffer())];
}

test("開いている .bluut がほかで書き換えられたら、開いていた表のまま読み直す。保存していない変更があれば読み直さずに知らせる", async ({ page }) => {
  await openLocalFile(page, "売上.bluut", Buffer.from(await twoTableBook(1200)));
  const tables = page.getByRole("navigation", { name: "テーブル" });
  await tables.getByRole("button", { name: "顧客" }).click();
  await expect(activeTable(page)).toHaveText("顧客");

  // マクロが売上の金額を書き換えた：顧客の表を開いたまま読み直し、売上の表を開くと新しい値になっている
  await changeOutside(page, "売上.bluut", await twoTableBook(5000));
  await expect(page.getByText("「売上.bluut」がほかで書き換えられたので、読み直しました")).toBeVisible();
  await expect(activeTable(page)).toHaveText("顧客");
  await tables.getByRole("button", { name: "売上" }).click();
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toMatch(/^5,?000$/);
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // 保存していない変更があれば、読み直さずに知らせる（入力した値は残る）
  await typeFirstCell(page, "7");
  await changeOutside(page, "売上.bluut", await twoTableBook(9000));
  await expect(page.getByText("保存していない変更があるので読み直していません")).toBeVisible();
  await expect.poll(() => cellText(page, 0, 0)).toBe("7");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
});

test("履歴を残したブックの保存に失敗しても、元のファイルと残した時点はそのまま。直してから保存すると時点も入る", async ({ page }) => {
  await typeFirstCell(page, "100");
  await setFs(page, { nextSave: "履歴.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const before = (await fs(page)).files["履歴.bluut"]!;

  await (await historyItem(page, "履歴に残す")).click();
  const dialog = page.getByRole("dialog", { name: "履歴に残す" });
  await dialog.getByRole("textbox", { name: "メモ" }).fill("締め前");
  await dialog.getByRole("textbox", { name: "メモ" }).press("Enter");
  await expect(dialog).toBeHidden();
  await typeFirstCell(page, "200");

  // 書き込みに失敗する：理由を出し、未保存のまま。元のファイルは変わらない
  await setFs(page, { failWrite: true });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("alert")).toContainText("履歴.bluut");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  expect((await fs(page)).files["履歴.bluut"]).toEqual(before);
  await (await historyItem(page, "履歴を表示")).click();
  const list = page.getByRole("dialog", { name: "履歴" });
  await expect(list.getByTestId("snapshot-1")).toContainText("締め前");
  await list.getByRole("button", { name: "閉じる" }).click();

  // 直してから保存すると、時点も入る。開き直すと一覧に出る
  await setFs(page, { failWrite: false });
  await page.getByTestId("cell-editor").focus();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByText("履歴 1 件も含めて保存しました", { exact: false })).toBeVisible();
  const back = await savedBook(page, "履歴.bluut");
  expect(back.snapshots.map((s) => [s.number, s.memo])).toEqual([[1, "締め前"]]);
  expect(back.table(back.tables[0]!.id).readRows(0, 1)).toEqual([["200"]]);
});

test("計算列は .bluut を提案し、CSVを選ぶと数式エラーの行数もまとめて確認する", async ({ page }) => {
  const original = "a,z\n-2.5,0\n-7,3\n";
  await openLocalFile(page, "test.csv", original);
  await page.keyboard.press("ArrowRight");
  await startFormulaColumn(page);
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("[a]/[z]");
  await expect(page.getByTestId("formula-type")).toBeVisible();
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellError(0, 2))).toBeTruthy();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await fs(page)).savePickers.at(-1)?.suggestedName).toBe("test.bluut");
  await setFs(page, { nextSave: "test.csv" });
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("値だけを書きます");
  await expect(confirm).toContainText("計算できない行が1行あります");
  await expect(confirm).toContainText("空欄");
  await confirm.getByRole("button", { name: "キャンセル" }).click();
  expect(await fileText(page, "test.csv")).toBe(original);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await page.keyboard.press("ControlOrMeta+s");
  await confirm.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => fileText(page, "test.csv")).toContain("\r\n-2.5,0,\r\n-7,3,-2.");
  await expect(confirm).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
});

test("CSVで履歴を追加すると通常保存は .bluut を提案し、履歴付きで保存できる", async ({ page }) => {
  const original = "数量\r\n10\r\n";
  await openLocalFile(page, "在庫.csv", original);
  await (await historyItem(page, "履歴に残す")).click();
  const memo = page.getByRole("textbox", { name: "メモ" });
  await memo.fill("締め前");
  await memo.press("Enter");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await fs(page)).savePickers.at(-1)?.suggestedName).toBe("在庫.bluut");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await setFs(page, { nextSave: "在庫.xlsx" });
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("履歴");
  await confirm.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(async () => (await fs(page)).files["在庫.xlsx"]?.bytes.length).toBeGreaterThan(0);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await expect(page.getByTestId("save-target")).toHaveText("在庫.csv");
  await setFs(page, { nextSave: "在庫.bluut" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect((await savedBook(page, "在庫.bluut")).snapshots.map(s => s.memo)).toEqual(["締め前"]);
  expect(await fileText(page, "在庫.csv")).toBe(original);
});
