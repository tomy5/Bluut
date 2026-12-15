import { writeFrogel } from "../../../src/engine/io/frogel/frogel";
import { makeConstant } from "../../../src/engine/store/constant";
import { meta, testTable } from "../../unit/engine/table";
import { expect, test, type Page } from "../fixtures";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  SMALL_CSV,
  cellCenter,
  cellText,
  clickCell,
  importCsv,
  openApp,
  openSaved,
  saveBook,
  selection,
  waitForGridDrawn,
  activeTable, ribbonButton } from "../helpers";

// 新しく作る列の幅と、右端の空の列の幅はどちらも 120
const W = [120, 120, 120, 120];

// 入力用の空行の行番号欄と、空列の列名欄（下段）の中心
const rowNumberWidth = 48;
const rowPlus = (rows: number) => ({ x: rowNumberWidth / 2, y: HEADER_HEIGHT + ROW_HEIGHT * (rows + 0.5) });
async function columnPlus(page: Page, count: number) {
  const cell = await page.evaluate((c) => window.__frogel!.grid!.cellBox(0, c)!, count);
  return { x: cell.x + cell.width / 2, y: HEADER_HEIGHT - ROW_HEIGHT / 2 };
}

async function rightClick(page: Page, x: number, y: number) {
  await page.mouse.click(x, y, { button: "right" });
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
});

test("重複を削除と健康診断は、空の表では使えず、値が 0 でも使える。最後の値を消すと再び使えない", async ({ page }) => {
  const duplicates = await ribbonButton(page, "重複を削除");
  const check = await ribbonButton(page, "健康診断");
  await expect(duplicates).toBeDisabled();
  await expect(check).toBeDisabled();
  for (const [key, label] of [["U", "重複を削除"], ["H", "健康診断"]] as const) {
    await page.keyboard.press(`ControlOrMeta+Alt+Shift+Key${key}`);
    await expect(page.getByTestId("notice")).toContainText(label + "…：対象の行に値がありません");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  await clickCell(page, 0, 0, W);
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await expect(duplicates).toBeEnabled();
  await expect(check).toBeEnabled();
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Delete");
  await expect(duplicates).toBeDisabled();
  await expect(check).toBeDisabled();
});

test("下端と右端の＋で空の行と列を1つずつ追加し、操作ごとに元に戻せる", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  const size = page.getByTestId("table-size");
  const row = rowPlus(1);
  const column = await columnPlus(page, 1);

  await grid.hover({ position: row });
  await expect(grid).toHaveCSS("cursor", "pointer");
  await grid.click({ position: row });
  await expect(size).toHaveText("2行 × 1列");
  await grid.hover({ position: column });
  await expect(grid).toHaveCSS("cursor", "pointer");
  await grid.click({ position: column });
  await expect(size).toHaveText("2行 × 2列");
  await expect(page.getByTestId("save-status")).toBeEmpty();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(size).toHaveText("2行 × 1列");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(size).toHaveText("1行 × 1列");
});

test("＋の外で離すと追加せず、入力途中で押すと値を確定してから追加する", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  await grid.hover({ position: rowPlus(1) });
  await page.mouse.down();
  await grid.hover({ position: await columnPlus(page, 1) });
  await page.mouse.up();
  await clickCell(page, 1, 0, W);
  await page.keyboard.type("123");
  await grid.click({ position: rowPlus(1) });
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 1列");
  await expect.poll(() => cellText(page, 1, 0)).toBe("123");
  await expect.poll(() => selection(page)).toMatchObject({ anchor: { row: 2, col: 0 } });
});

test("先頭のセルを選んでいても＋は末尾に追加し、元の右下の値を動かさない", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
  const grid = page.getByRole("grid", { name: "表" });
  const size = page.getByTestId("table-size");
  await clickCell(page, 0, 0);
  await grid.click({ position: rowPlus(5) });
  await expect(size).toHaveText("6行 × 4列");
  await clickCell(page, 0, 0);
  await grid.click({ position: await columnPlus(page, 4) });
  await expect(size).toHaveText("6行 × 5列");
  await expect.poll(() => cellText(page, 4, 3)).toBe("10400");
});

test("自動はアイコンなしで、列名の左の余白から型を選べる", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  const position = { x: rowNumberWidth + 14, y: HEADER_HEIGHT - ROW_HEIGHT / 2 };
  await grid.hover({ position });
  await expect(grid).toHaveAttribute("title", /^型：自動/);
  await grid.click({ position });
  const menu = page.getByTestId("type-menu");
  const auto = menu.getByRole("radio", { name: "自動" });
  await expect(auto).toBeChecked();
  await expect(auto.locator("svg")).toHaveCount(0);
  await menu.getByRole("radio", { name: "数値" }).click();
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.typeIconName(0))).toBe("数値");
});

test("最初に入れた値で列の型が決まり、一番下の空の行に続けて入力できる", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1200");
  await expect(page.getByTestId("notice")).toHaveText("「列1」を数値の列にしました。型は「列の設定」で変えられます");

  // Enter で一番下の空の行へ移り、そのまま入力すると行が増える
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 0 });
  await page.keyboard.type("300");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 1列");
  await expect.poll(() => cellText(page, 1, 0)).toBe("300");
  expect((await selection(page)).anchor).toEqual({ row: 2, col: 0 });

  // 型が決まった列には、型に合わない値は入らない
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("千円");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("数値として読めません：「千円」");
});

test("一番下の空の行に続けて入力しても、前の行を上書きしない（古い表の情報があとから届いても選んだセルが戻らない）", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  const values = ["10", "20", "30", "40", "50", "60"];
  for (const [i, v] of values.entries()) {
    await page.keyboard.type(v);
    await page.keyboard.press("Enter");
    // 確定した値が見えたらすぐ次を打つ（画面の再描画より先に打つことがある）
    await expect.poll(() => cellText(page, i, 0)).toBe(v);
  }
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 1列");
  for (const [i, v] of values.entries()) expect(await cellText(page, i, 0)).toBe(v);
});

test("数値の列は、小数の桁を列でいちばん長い桁にそろえて出す。値を消すと桁を数え直す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("20");
  // 小数を入れると、ほかの行も同じ桁で出る（入力した行より上の行も）
  await page.keyboard.type("1.2222");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 2, 0)).toBe("1.2222");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1.0000");
  expect(await cellText(page, 1, 0)).toBe("20.0000");
  // 値そのものは変わらない（編集を始めると元の値）
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("F2");
  await expect(page.getByRole("textbox", { name: "セルの入力" })).toHaveValue("1");
  await page.keyboard.press("Escape");
  // 小数の値を消すと、元の桁に戻る
  await clickCell(page, 2, 0, W);
  await page.keyboard.press("Delete");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1");
});

test("右端の空の列に入力すると列が増え、元に戻すと消える", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("2026/12/06");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("2026-12-06");
  await expect(page.getByTestId("notice")).toContainText("「列2」を日付の列にしました");
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 2 });

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
});

test("確定を待たずに続けて打っても、文字や Enter を落とさない。Tab のあとの Enter は次の行の始めの列へ", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  // 待たずに打つ（前のセルの確定の返事が届く前に、次のキーが届く）
  for (const [text, key] of [["10", "Tab"], ["20", "Enter"], ["30", "Tab"], ["40", "Enter"]] as const) {
    await page.keyboard.type(text);
    await page.keyboard.press(key);
  }
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  for (const [r, c, v] of [[0, 0, "10"], [0, 1, "20"], [1, 0, "30"], [1, 1, "40"]] as const) {
    await expect.poll(() => cellText(page, r, c)).toBe(v);
  }
});

test("表より大きい範囲を貼り付けると、行と列が増えて型も決まる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("りんご\t100\nみかん\t200\nぶどう\t300"));
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");
  await expect(page.getByTestId("notice")).toContainText("2列の型を値から決めました。列1：テキスト、列2：数値");
  await expect.poll(() => cellText(page, 2, 1)).toBe("300");
});

test("右クリックのメニューで行や列を足したり消したりする", async ({ page }) => {
  // 2行2列にしておく
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("A");
  await page.keyboard.press("Tab");
  await page.keyboard.type("B");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");

  // セルの上で：下に行を挿入
  const cell = await cellCenter(page, 0, 0, W);
  await rightClick(page, cell.x, cell.y);
  const menu = page.getByRole("menu", { name: "セルのメニュー" });
  const clipboard = /^(切り取り|コピー|貼り付け)/;
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: clipboard })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "行を削除" })).toBeEnabled();
  await menu.getByRole("menuitem", { name: "下に行を挿入" }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  expect((await selection(page)).anchor.row).toBe(1);

  // 列の見出しの上で：左に列を挿入して、その列を削除
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await rightClick(page, box.x + 48 + 120 + 60, box.y + HEADER_HEIGHT / 2);
  const columnMenu = page.getByRole("menu", { name: "列のメニュー" });
  const insertLeft = columnMenu.getByRole("menuitem", { name: "左に列を挿入" });
  await expect(insertLeft).toHaveAttribute("title", /^(⇧⌥⌘L|Ctrl\+Alt\+Shift\+L)$/);
  await insertLeft.click();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 3列");
  await rightClick(page, box.x + 48 + 120 + 60, box.y + HEADER_HEIGHT / 2);
  await columnMenu.getByRole("menuitem", { name: "列を削除" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("B");

  // 足した空の行は表の一番下にあり、その下にも値がないので、一番下の空の行と同じく消せない。Esc で閉じる
  const rowMenu = page.getByRole("menu", { name: "行のメニュー" });
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 28 + 14);
  await expect(rowMenu.getByRole("menuitem", { name: "行を削除" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(rowMenu).toBeHidden();
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 2 * 28 + 14);
  await expect(rowMenu.getByRole("menuitem", { name: "行を削除" })).toBeDisabled();
  await page.keyboard.press("Escape");

  // 行番号の上で：値のある行の上に空の行を入れると、あいだの空の行なので消せる
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 14);
  const insertAbove = rowMenu.getByRole("menuitem", { name: "上に行を挿入" });
  await expect(insertAbove).toHaveAttribute("title", /^(⇧⌥⌘A|Ctrl\+Alt\+Shift\+A)$/);
  await expect(rowMenu.getByRole("menuitem", { name: clipboard })).toHaveCount(0);
  await insertAbove.click();
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 14);
  await rowMenu.getByRole("menuitem", { name: "行を削除" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await expect.poll(() => cellText(page, 0, 0)).toBe("A");
});

test("作ったばかりのテーブル（空の1行1列）には消せる行も列もないので、削除はオフ", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await expect(await ribbonButton(page, "行を削除")).toBeDisabled();
  await expect(await ribbonButton(page, "列を削除")).toBeDisabled();
  const cell = await cellCenter(page, 0, 0, W);
  await rightClick(page, cell.x, cell.y);
  const menu = page.getByRole("menu", { name: "セルのメニュー" });
  await expect(menu.getByRole("menuitem", { name: "行を削除" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "列を削除" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // 値を入れると消せる
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("A");
  await clickCell(page, 0, 0, W);
  await expect(await ribbonButton(page, "行を削除")).toBeEnabled();
  await expect(await ribbonButton(page, "列を削除")).toBeEnabled();
});

test("すべての列は消せず、理由と代わりの方法を出す", async ({ page }) => {
  // 空の列はもともと消せないので、値を入れておく
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  // 入力が表に届いてから（届く前に開いたメニューは、表の描き直しで閉じる）
  await expect.poll(() => cellText(page, 0, 0)).toBe("A");
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await rightClick(page, box.x + 48 + 60, box.y + HEADER_HEIGHT / 2);
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "列を削除" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "すべての列は削除できません。テーブルごと消すときは、左の一覧でテーブルを右クリックして「テーブルを削除」を選んでください",
  );
});

test("上限に達した項目だけ追加を止め、テーブルの複製も制限する", async ({ page }) => {
  const tables = Array.from({ length: 99 }, (_, i) =>
    testTable(`t${i + 1}`, `表${i + 1}`, [[meta("c1", "値", "number"), [i + 1]]]),
  );
  const constants = Array.from({ length: 99 }, (_, i) => makeConstant(`k${i + 1}`, `係数${i + 1}`, "number"));
  const file = await writeFrogel({ tables, constants });
  await openSaved(page, { name: "上限.bluut", mimeType: "application/zip", buffer: Buffer.from(await file.arrayBuffer()) });
  const addTable = page.getByRole("button", { name: "新しいテーブル" });
  const addConstant = page.getByRole("button", { name: "新しい定数" });
  await addTable.click();
  await expect(page.locator(".table-item")).toHaveCount(100);
  await expect(addTable).toBeDisabled();
  await expect(addTable).toHaveAttribute("title", /^(⌥⌘T|Ctrl\+Alt\+T)$/);
  await expect(addTable).toHaveAttribute("aria-description", /テーブル.*100個/);
  await page.locator(".table-item").first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "テーブルをコピー" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await addConstant.click();
  await expect(page.locator(".constant-item")).toHaveCount(100);
  await expect(addConstant).toBeDisabled();
  await expect(addConstant).toHaveAttribute("title", /^(⇧⌥⌘K|Ctrl\+Alt\+Shift\+K)$/);
  await expect(addConstant).toHaveAttribute("aria-description", /定数.*100個/);
});

test("「新しいテーブル」で空の表を足す", async ({ page }) => {
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル2");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await waitForGridDrawn(page);
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
});

test("開き直すと、いつも空の表の新しいブックを出す", async ({ page }) => {
  const list = page.getByRole("navigation", { name: "テーブル" }).getByRole("button");
  await importCsv(page, SMALL_CSV);
  await expect(list).toHaveText([/sales-small/]);
  const saved = await saveBook(page);

  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(list).toHaveText([/テーブル1/]);
  // 起動したときの空の表は変更に数えない
  await expect(page.getByTestId("save-status")).toBeEmpty();

  // 保存したファイルには、置き換えた空の表は残っていない
  await openSaved(page, saved);
  await expect(list).toHaveText([/sales-small/]);
});

test("左の一覧でテーブルを右クリックして削除する", async ({ page }) => {
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル2");
  const list = page.getByRole("navigation", { name: "テーブル" });

  // 開いていないテーブルも消せる。消したあとも、開いているテーブルはそのまま
  await list.getByRole("button", { name: /テーブル1/ }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "テーブルを削除" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("テーブル「テーブル1」を削除しますか？");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル2/]);
  await expect(activeTable(page)).toHaveText("テーブル2");

  // キーボード（Shift+F10）でも開け、Esc で閉じる
  await list.getByRole("button", { name: /テーブル2/ }).focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "テーブルのメニュー" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await (await ribbonButton(page, "元に戻す")).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル1/, /テーブル2/]);
});

test("左の一覧でテーブルを複数選び、まとめて削除する（Shift+↑↓・Delete、Shift・⌘＋クリック・右クリック）", async ({ page }) => {
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル4");
  const list = page.getByRole("navigation", { name: "テーブル" });
  const item = (name: string) => list.getByRole("button", { name: new RegExp(name) });
  const picked = list.locator(".table-item.picked");
  const dialog = page.getByRole("dialog");
  // マウスを当てると、省略されていても名前の全文が読め、選び方も分かる
  await expect(item("テーブル4")).toHaveAttribute("title", /^テーブル4\nダブルクリックで名前を変更、.+\nShift\+クリックで範囲を、(⌘|Ctrl)\+クリックで1つずつ選ぶ。/);

  // ↑ で上のテーブルを開き、Shift+↑ で選ぶ範囲を広げる（開いているテーブルは変えない）
  await item("テーブル4").focus();
  await page.keyboard.press("ArrowUp");
  await expect(activeTable(page)).toHaveText("テーブル3");
  await expect(item("テーブル3")).toBeFocused();
  await page.keyboard.press("Shift+ArrowUp");
  await expect(picked).toHaveText(["テーブル2", "テーブル3"]);
  await expect(activeTable(page)).toHaveText("テーブル3");

  // Delete：確かめてから、まとめて消す
  await page.keyboard.press("Delete");
  await expect(dialog).toContainText("次の2つのテーブルを削除しますか？");
  await expect(dialog.getByRole("listitem")).toHaveText(["テーブル2", "テーブル3"]);
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル1/, /テーブル4/]);
  await expect(picked).toHaveCount(0);

  // 元に戻すのは1回で、元の並びに戻る
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル1/, /テーブル2/, /テーブル3/, /テーブル4/]);

  // Shift＋クリックで続けて選び、⌘（Ctrl）＋クリックで1つ外す
  await item("テーブル1").click();
  await item("テーブル3").click({ modifiers: ["Shift"] });
  await expect(picked).toHaveText(["テーブル1", "テーブル2", "テーブル3"]);
  await item("テーブル2").click({ modifiers: ["ControlOrMeta"] });
  await expect(picked).toHaveText(["テーブル1", "テーブル3"]);
  await expect(activeTable(page)).toHaveText("テーブル1");

  // 選んだテーブルの上で右クリックすると、選んだ数だけ消す。「やめる」なら何も変わらない
  await item("テーブル3").click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "2つのテーブルを削除" }).click();
  await expect(dialog.getByRole("listitem")).toHaveText(["テーブル1", "テーブル3"]);
  // 下のボタンは ←→ でも移れ、端では止まる（初めは「やめる」）。「やめる」なら何も変わらない
  await expect(dialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(dialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("button", { name: "削除する" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("button", { name: "削除する" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(list.getByRole("button")).toHaveCount(4);

  // Backspace（Mac の delete キー）でも消せる
  await item("テーブル3").focus();
  await page.keyboard.press("Backspace");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル2/, /テーブル4/]);
  await expect(activeTable(page)).toHaveText(/テーブル2|テーブル4/);
});

test("左の一覧の右クリックで、名前を変え、テーブルをコピーする", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  const list = page.getByRole("navigation", { name: "テーブル" });
  const menuItem = (name: string) => page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name });

  // 名前を変更：その場の入力欄で変え、Enter で確定
  await list.getByRole("button", { name: /sales-small/ }).click({ button: "right" });
  await menuItem("名前を変更").click();
  const input = list.getByRole("textbox", { name: "テーブル名の変更" });
  await expect(input).toBeFocused();
  await input.fill("12月の売上");
  await input.press("Enter");
  await expect(list.getByRole("button")).toHaveText([/12月の売上$/]);
  await expect(activeTable(page)).toHaveText("12月の売上");

  // ダブルクリックでも変えられる。Esc なら変えない
  await list.getByRole("button", { name: /12月の売上/ }).dblclick();
  await expect(input).toBeFocused();
  await input.fill("取り消す名前");
  await input.press("Escape");
  await expect(list.getByRole("button")).toHaveText([/12月の売上/]);

  // コピー：すぐ下に足され、コピーが開く。値も写っている
  await list.getByRole("button", { name: /12月の売上/ }).click({ button: "right" });
  await menuItem("テーブルをコピー").click();
  await expect(list.getByRole("button")).toHaveText([/^12月の売上$/, /12月の売上のコピー$/]);
  await expect(activeTable(page)).toHaveText("12月の売上のコピー");
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
  await expect((await ribbonButton(page, "元に戻す"))).toHaveAttribute("aria-description", /テーブルのコピー/);
});

test("左の一覧にはテーブル名だけを出し、行数は出さない", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText(["sales-small"]);
});

test("テーブル名を変える入力欄に変わっても、位置と大きさは変わらない。保存の状態はブック名（名前のないブックではアプリの名前）のすぐ右", async ({ page }) => {
  // 保存の状態は変更があると出る
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");

  const list = page.getByRole("navigation", { name: "テーブル" });
  const item = list.getByRole("button").first();
  const plus = page.getByRole("button", { name: "新しいテーブル" });
  const [itemBox, plusBox] = [await item.boundingBox(), await plus.boundingBox()];
  await item.dblclick();
  expect(await list.getByRole("textbox", { name: "テーブル名の変更" }).boundingBox()).toEqual(itemBox);
  expect(await plus.boundingBox()).toEqual(plusBox);
  await page.keyboard.press("Escape");

  // 保存の状態は、名前のないブックではアプリの名前のすぐ右
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  const bookBox = (await page.getByRole("heading", { name: "Bluut" }).boundingBox())!;
  const statusBox = (await page.getByTestId("save-status").boundingBox())!;
  expect(statusBox.x - (bookBox.x + bookBox.width)).toBeLessThan(16);
});
