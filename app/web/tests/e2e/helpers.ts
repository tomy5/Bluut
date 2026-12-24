import { readFileSync } from "node:fs";
import { expect, type BrowserContext, type Page } from "@playwright/test";

export const SMALL_CSV = "tests/fixtures/sales-small.csv";

/** グリッドの寸法（src/grid/theme.ts と合わせる） */
export const ROW_HEIGHT = 28;
export const CHECK_HEIGHT = 14;
export const COLUMN_NUMBER_Y = CHECK_HEIGHT + 10;
export const HEADER_HEIGHT = CHECK_HEIGHT + 20 + ROW_HEIGHT;
export const COLUMN_NAME_Y = HEADER_HEIGHT - ROW_HEIGHT / 2;

/**
 * アプリを開く。初めは、手元のファイルに保存できないブラウザ（Safari・Firefox）と同じにする
 * （ファイルを選ぶ画面の関数を消し、保存は .bluut のダウンロードで確かめる）。
 * fileSave を付けると、Chrome のまま開く（選ぶ画面は、テストの中で置き換える）
 */
export async function openApp(page: Page, { fileSave = false }: { fileSave?: boolean } = {}): Promise<void> {
  if (!fileSave) await withoutFilePickers(page);
  await page.goto("/?debug");
  await waitForStartup(page);
}

async function waitForStartup(page: Page) {
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // 最初の表が描けるまで待つ（描く前にセルを押すと、入力が表に届かないことがある）
  await waitForGridDrawn(page);
  // 起動したら表にフォーカスが移る（次のフレームで移すので、その前にキーを押すと、開いた欄のフォーカスを奪われることがある）
  await expect(page.getByTestId("cell-editor")).toBeFocused();
}

/**
 * 「新規」を押し、新しいタブで開いたページを返す（起動して表が描けるまで待つ）。
 * 新しいタブでもファイルを選ぶ画面を使わないよう、先にブラウザ全体に設定しておく
 */
export async function newBookTab(page: Page): Promise<Page> {
  await withoutFilePickers(page.context());
  const [tab] = await Promise.all([page.context().waitForEvent("page"), (await ribbonButton(page, "新規")).click()]);
  await waitForStartup(tab);
  return tab;
}

/** ファイルを選ぶ画面の関数を消し、手元のファイルに保存できないブラウザ（Safari・Firefox）と同じにする。開く前に呼ぶ */
export async function withoutFilePickers(page: Page | BrowserContext): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) {
      delete w[name];
      // 消せなかったとき（関数が祖先にあるとき）は、ないことにする
      if (name in w) Object.defineProperty(window, name, { value: undefined, configurable: true });
    }
  });
}

type FileInput = string | SavedFile;

/** 「開く」でファイルを選んだことにする（新しいブックとして開く） */
export async function chooseFileToOpen(page: Page, file: FileInput): Promise<void> {
  await page.getByTestId("open-file-input").setInputFiles(file);
}

/** 表に落とすと開く。左のテーブル一覧に落とすと今のブックに取り込む。 */
export async function dropFile(page: Page, file: FileInput, target = page.locator("main.main")): Promise<void> {
  const f = typeof file === "string" ? { name: file.split("/").at(-1)!, mimeType: "text/csv", buffer: readFileSync(file) } : file;
  const dataTransfer = await page.evaluateHandle(
    ({ name, mimeType, bytes }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
      return dt;
    },
    { name: f.name, mimeType: f.mimeType, bytes: [...f.buffer] },
  );
  await target.dispatchEvent("dragover", { dataTransfer });
  await target.dispatchEvent("drop", { dataTransfer });
}

/** 開いているテーブルの名前（左サイドパネルで選ばれている行） */
export function activeTable(page: Page) {
  return page.getByRole("navigation", { name: "テーブル" }).locator('[aria-current="page"] .table-name');
}

/** CSV・TSV を「開く」から新しいブックとして開き、その表が開くのを待つ（型は値から推測される） */
export async function importCsv(page: Page, file: FileInput): Promise<void> {
  await chooseFileToOpen(page, file);
  const name = (typeof file === "string" ? file.split("/").at(-1)! : file.name).replace(/\.(csv|tsv|txt)$/i, "");
  await expect(page.getByTestId("book-name")).toHaveText(name);
  await expect(activeTable(page)).toHaveText(name);
}

export function csv(name: string, text: string): SavedFile {
  return { name, mimeType: "text/csv", buffer: Buffer.from(text) };
}

/** 表の見えている範囲が、値の届いていないセルなしで描かれるまで待つ */
export async function waitForGridDrawn(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__bluut?.lastFrame?.missingCells)).toBe(0);
}

export function cellText(page: Page, row: number, col: number): Promise<string | undefined> {
  return page.evaluate(([r, c]) => window.__bluut!.grid!.cellText(r!, c!), [row, col]);
}

/** 1回の描画状態から列を読み取る。並べ替えや絞り込みの前後の値を混ぜない。 */
export function columnText(page: Page, col: number, rows: number) {
  return page.evaluate(({ col, rows }) => {
    const grid = window.__bluut!.grid!;
    return Array.from({ length: rows }, (_, row) => grid.cellText(row, col));
  }, { col, rows });
}

/** 「グループ化」で、そのセルの値を描いていないか */
export function cellHidden(page: Page, row: number, col: number): Promise<boolean> {
  return page.evaluate(([r, c]) => window.__bluut!.grid!.isRepeatHidden(r!, c!), [row, col]);
}

export function selection(page: Page) {
  return page.evaluate(() => window.__bluut!.grid!.selection);
}

/** 自動調整・ズーム・スクロール後のセルの中心を使う。 */
export async function cellCenter(page: Page, row: number, col: number, _widths?: number[]): Promise<{ x: number; y: number }> {
  const box = await page.getByRole("grid", { name: "表" }).boundingBox();
  const cell = await page.evaluate(([r, c]) => window.__bluut!.grid!.cellBox(r!, c!), [row, col]);
  if (!box || !cell) throw new Error(`セルが表示されていません。行 ${row + 1}、列 ${col + 1}`);
  return { x: box.x + cell.x + cell.width / 2, y: box.y + cell.y + cell.height / 2 };
}

export async function clickCell(page: Page, row: number, col: number, _widths?: number[]): Promise<void> {
  const { x, y } = await cellCenter(page, row, col);
  await page.mouse.click(x, y);
}

/** 保存したファイル（手元のファイルに保存できないブラウザでは、「保存」で .bluut をダウンロードする） */
export type SavedFile = { name: string; mimeType: string; buffer: Buffer };

/**
 * 名前のないブック（新しいブック）をダウンロードするときに出る「ブックの名前を付ける」に、name を入れて進める。
 * 名前の付いたブックでは何も出ないので、先にダウンロードが始まればそのまま返す
 */
export async function nameBookIfAsked<T>(page: Page, downloading: Promise<T>, name = "Book"): Promise<T> {
  const dialog = page.getByRole("dialog", { name: "ブックの名前を付ける" });
  const asked = await Promise.race([downloading.then(() => false), dialog.waitFor({ state: "visible", timeout: 120_000 }).then(() => true)]);
  if (asked) {
    await dialog.getByRole("textbox", { name: "ブックの名前" }).fill(name);
    await dialog.getByRole("textbox", { name: "ブックの名前" }).press("Enter");
  }
  return downloading;
}

/** 上の「保存」を押す（.bluut のダウンロード）。名前のないブックなら name（初めは Book）を付ける。保存済みになるのを待ち、ダウンロードしたファイルを返す */
export async function saveBook(page: Page, name = "Book"): Promise<SavedFile> {
  const downloading = page.waitForEvent("download", { timeout: 120_000 });
  await (await ribbonButton(page, "保存")).click();
  const download = await nameBookIfAsked(page, downloading, name);
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 120_000 });
  return { name: download.suggestedFilename(), mimeType: "application/octet-stream", buffer: readFileSync(await download.path()) };
}

/** 保存したファイルを「開く」で開き直す */
export async function openSaved(page: Page, file: SavedFile): Promise<void> {
  await chooseFileToOpen(page, file);
  await expect(page.getByTestId("book-name")).toHaveText(file.name.replace(/\.bluut$/, ""));
}

/** リボンのボタンがあるタブ */
const RIBBON_TAB: Record<string, string> = {
  新規: "ファイル",
  開く: "ファイル",
  取り込み: "ファイル",
  詳細フィルター: "操作", 保存した条件: "操作", 集計表を作成: "操作",
  サンプルを開く: "ファイル",
  保存: "ファイル",
  名前を付けて保存: "ファイル",
  ダウンロード: "ファイル",
  履歴: "ファイル",
  検索: "操作",
  置換: "操作",
  関数一覧: "ヘルプ",
  ショートカットキー: "ヘルプ",
  すべての列をグループ化: "表示",
  桁区切り: "表示",
  パーセント: "表示",
  重複を削除: "操作",
  "1行目を見出しにする": "操作",
  ユーザー定義関数: "開発",
  マクロ: "開発",
  行と列の強調: "表示",
  行の縞: "表示",
  列の縞: "表示",
  集計行: "表示",
  行と列を入れ替え: "表示",
  GitHub: "ヘルプ",
  不具合を報告: "ヘルプ",
};

/** リボンのボタン。そのボタンのあるタブを開いてから返す */
export async function ribbonButton(page: Page, name: string) {
  const tab = RIBBON_TAB[name];
  if (!tab) throw new Error(`リボンのタブが未登録です。ボタン名「${name}」`);
  await page.getByRole("tab", { name: tab, exact: true }).click();
  return page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name, exact: true });
}

export function headerButton(page: Page, name: "元に戻す" | "やり直す") {
  return page.locator(".book-actions").getByRole("button", { name });
}

export async function historyItem(page: Page, name: string) {
  await (await ribbonButton(page, "履歴")).click();
  return page.getByRole("menu", { name: "履歴", exact: true }).getByRole("menuitem", { name, exact: true });
}

export async function openFileSettings(page: Page, tab: "自動判定" | "自動復旧" | "保存" | "健康診断" = "自動判定") {
  await page.getByRole("banner").getByRole("button", { name: "設定", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "設定", exact: true });
  if (tab !== "自動判定") await dialog.getByRole("tab", { name: tab }).click();
  await expect(dialog.getByRole("tabpanel", { name: tab })).toBeVisible();
  return dialog;
}

export async function openColumnMenu(page: Page, col: number) {
  const rect = await page.evaluate((c) => window.__bluut!.grid!.headerScreenRect(c)!, col);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  const menu = page.getByRole("menu", { name: "列のメニュー" });
  await expect(menu).toBeVisible();
  return menu;
}

export const iconName = (page: Page, col: number) => page.evaluate((c) => window.__bluut!.grid!.typeIconName(c), col);

/** 見出しの型のアイコンを押す */
export async function clickTypeIcon(page: Page, col: number) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const icon = (await page.evaluate((c) => window.__bluut!.grid!.typeIconBox(c), col))!;
  await page.mouse.click(box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
  const menu = page.getByTestId("type-menu");
  await expect(menu).toBeVisible();
  return menu;
}

export async function expectColumnName(page: Page, col: number, name: string) {
  const menu = await clickTypeIcon(page, col);
  await expect(menu).toHaveAccessibleName(`「${name}」の型`);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

export async function chooseColumnType(page: Page, col: number, name: string) {
  const menu = await clickTypeIcon(page, col);
  await menu.getByRole("radio", { name, exact: true }).click();
  await expect(menu).toBeHidden();
}

/** 選択範囲の右に列を足し、追加した列に選択が移ってから設定を開く。 */
export async function addColumnAndOpenSettings(page: Page) {
  const { anchor, focus } = await selection(page);
  const next = Math.max(anchor.col, focus.col) + 1;
  // 数式の確定後も入力欄にフォーカスが残るため、見出しのメニューから挿入する。
  const header = await page.evaluate((col) => window.__bluut!.grid!.headerScreenRect(col)!, next - 1);
  await page.mouse.click((header.left + header.right) / 2, header.bottom - 14, { button: "right" });
  await page.getByRole("menuitem", { name: "右に列を挿入" }).click();
  await expect.poll(async () => (await selection(page)).anchor.col).toBe(next);
  const panel = page.getByTestId("text-panel");
  if (!(await panel.isVisible())) {
    // 定数の設定が開いているときも、追加した列ヘッダーから列の設定に切り替える。
    const added = await page.evaluate((col) => window.__bluut!.grid!.headerScreenRect(col)!, next);
    await page.mouse.click((added.left + added.right) / 2, added.bottom - 14);
  }
  await expect(panel).toBeVisible();
}

export async function startFormulaColumn(page: Page) {
  await addColumnAndOpenSettings(page);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await chooseColumnType(page, (await selection(page)).anchor.col, "数式");
  await panel.getByRole("textbox", { name: "数式" }).waitFor();
}

/** 「ダウンロード」にマウスを当てて出るメニューから形式を選ぶ。ダウンロードが始まるのを待つ */
export async function downloadAs(page: Page, format: "Bluut" | "Excel" | "CSV" | "TSV", timeout?: number, name = "Book") {
  await (await ribbonButton(page, "ダウンロード")).hover();
  const downloading = page.waitForEvent("download", timeout === undefined ? {} : { timeout });
  await page.getByRole("menu", { name: "ダウンロードする形式" }).getByRole("menuitem", { name: new RegExp(`^${format} 形式`) }).click();
  return format === "CSV" || format === "TSV" ? downloading : nameBookIfAsked(page, downloading, name);
}
