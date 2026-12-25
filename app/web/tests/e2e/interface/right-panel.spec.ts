import { expect, test, type Page } from "../fixtures";
import { COLUMN_NAME_Y, cellText, cellCenter, chooseColumnType, clickCell, csv, iconName, importCsv, openApp, headerButton, selection, waitForGridDrawn } from "../helpers";

// 右サイドパネルに列の設定とセルの値を縦に並べる。定数の設定は専用画面で開く。
// 初めは閉じておく。テキストの列に移っても、自動で開かない。

// 件名（テキスト）・メモ（改行を含むテキスト）・数量（数値）
const DATA = '件名,メモ,数量\n見積,"1行目\n2行目",3\n請求,短いメモ,5\n納品,"上\n中\n下",7\n';

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
// 「閉じた右サイドパネル」にも部分一致しないよう、名前は完全一致で探す
const rightPanel = (page: Page) => page.getByRole("complementary", { name: "右サイドパネル", exact: true });
const strip = (page: Page) => page.getByRole("complementary", { name: "閉じた右サイドパネル" });
const textInput = (page: Page) => page.getByTestId("text-panel-input");
const columnPanel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const textPanel = (page: Page) => page.getByTestId("text-panel");

/** 列ヘッダーの列名をクリックする */
async function clickHeader(page: Page, col: number) {
  const box = (await grid(page).boundingBox())!;
  const { x } = await cellCenter(page, 0, col);
  await page.mouse.click(x, box.y + COLUMN_NAME_Y);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
});

test("初めは閉じている。列ヘッダーを押すと右サイドパネルに列の設定、その下にセルの値が表示される", async ({ page }) => {
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).getByRole("button", { name: "右サイドパネルを開く" })).toHaveAttribute("aria-expanded", "false");
  await expect(rightPanel(page)).toHaveCount(0);
  // テキストの列のセルを押しても、閉じたまま
  await clickCell(page, 0, 1);
  await expect(rightPanel(page)).toHaveCount(0);

  await clickHeader(page, 1);
  await expect(rightPanel(page)).toBeVisible();
  await expect(columnPanel(page)).toBeHidden();
  await expect(textInput(page)).toHaveValue("1行目\n2行目");
  await clickCell(page, 0, 2);
  await expect(rightPanel(page).getByRole("tab")).toHaveCount(0);
  await expect(rightPanel(page).getByRole("button", { name: "右サイドパネルを閉じる" })).toHaveAttribute("aria-expanded", "true");
  await expect(columnPanel(page)).toBeVisible();
  await expect(textPanel(page)).toBeVisible();
  await expect(rightPanel(page).getByTestId("text-panel")).toBeVisible();
  const settings = (await columnPanel(page).boundingBox())!;
  const value = (await textPanel(page).boundingBox())!;
  expect(value.y).toBeGreaterThanOrEqual(settings.y + settings.height - 1);
  await expect(columnPanel(page).getByRole("checkbox", { name: "桁区切り" })).toBeVisible();
  await expect(columnPanel(page)).not.toContainText(/グループ化|列の固定|列を固定/);
  await expect(textInput(page)).toHaveValue("3");
  await page.getByRole("tab", { name: "表示", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: "全文", exact: true })).toHaveCount(0);
});

test("セル移動で表示形式の設定とセルの値が同時に変わり、⌥⌘P で全文にフォーカスできる", async ({ page }) => {
  await clickHeader(page, 2);
  await clickCell(page, 1, 2);
  await expect(columnPanel(page)).toBeVisible();
  await expect(textInput(page)).toHaveValue("5");
  await expect(textInput(page)).toBeEditable();
  await clickCell(page, 2, 1);
  await expect(textInput(page)).toHaveValue("上\n中\n下");

  await expect(columnPanel(page)).toBeHidden();
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await expect(textInput(page)).toBeFocused();
  await expect(page.getByTestId("text-panel-toggle")).toHaveAttribute("aria-expanded", "true");

  // 右サイドパネルを閉じた状態でも、ショートカットで開いて編集できる
  await rightPanel(page).getByRole("button", { name: "右サイドパネルを閉じる" }).click();
  await expect(strip(page)).toBeVisible();
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await expect(textInput(page)).toBeFocused();
  await expect(rightPanel(page)).toBeVisible();
  await expect(textInput(page)).toHaveAttribute("rows", "8");
});

test("セルの値から日付・日時・時刻・通貨・真偽値・選択肢を編集しても列の型が変わらない", async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 900 });
  await importCsv(page, csv("予約.csv", [
    "予約日,受付日時,開始時刻,料金,確認済み,会場",
    "2026-12-01,2026-11-30 14:15:20,09:00:00,1200,FALSE,東京",
    "2026-12-02,2026-12-01 10:20:30,12:30:15,900,TRUE,大阪",
  ].join("\n")));
  await waitForGridDrawn(page);
  for (const [i, type] of ["通貨 ¥", "真偽値", "選択肢"].entries()) {
    await chooseColumnType(page, i + 3, type);
    await expect.poll(() => iconName(page, i + 3)).toBe(type);
  }
  await clickHeader(page, 0);
  await clickCell(page, 0, 0);
  const edits = [
    ["日付", "2026/12/5", "2026-12-05"],
    ["日時", "2026/12/3 9:30:15", "2026-12-03 09:30:15"],
    ["時刻", "8:10:25", "08:10:25"],
    ["通貨 ¥", "1500", "¥1,500"],
    ["真偽値", "TRUE", "TRUE"],
    ["選択肢", "大阪", "大阪"],
  ] as const;
  for (const [col, [type, value, expected]] of edits.entries()) {
    if (col > 0) await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await selection(page)).anchor.col).toBe(col);
    if (type === "選択肢") {
      const choices = textPanel(page).getByRole("combobox");
      await expect(choices.locator("option:checked")).toHaveText("東京");
      await choices.focus();
      await choices.selectOption({ label: value });
    } else {
      await expect(textInput(page)).toBeEditable();
      await textInput(page).fill(value);
      await textInput(page).press("ControlOrMeta+Enter");
    }
    await expect(page.getByTestId("cell-editor"), type).toBeFocused();
    await expect.poll(() => cellText(page, 0, col)).toBe(expected);
    expect(await iconName(page, col)).toBe(type);
  }
});

test("ボタンで閉じると 24px の欄になって表が広がり、開くと列の設定に戻る。読み込み直すと必ず閉じ、保存の状態は変わらない", async ({ page }) => {
  const status = page.getByTestId("save-status");
  const before = await status.getAttribute("data-status");
  const undoDisabled = await headerButton(page, "元に戻す").isDisabled();

  await clickHeader(page, 2);
  const narrow = (await grid(page).boundingBox())!.width;
  await rightPanel(page).getByRole("button", { name: "右サイドパネルを閉じる" }).click();
  await expect(rightPanel(page)).toHaveCount(0);
  expect(Math.round((await strip(page).boundingBox())!.width)).toBeLessThanOrEqual(24);
  await expect.poll(async () => (await grid(page).boundingBox())!.width).toBeGreaterThan(narrow + 200);

  await strip(page).getByRole("button", { name: "右サイドパネルを開く" }).click();
  await expect(columnPanel(page)).toBeVisible();

  // 旧バージョンで「開く」が記録されていても、起動時は閉じる。
  await page.evaluate(() => localStorage.setItem("frogel.panelCollapsed", "false"));
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(strip(page)).toBeVisible();
  await expect(rightPanel(page)).toHaveCount(0);
  await strip(page).getByRole("button", { name: "右サイドパネルを開く" }).click();
  await expect(textPanel(page)).toBeVisible();
  // 閉じて読み込み直すと、閉じたまま始まる
  await rightPanel(page).getByRole("button", { name: "右サイドパネルを閉じる" }).click();
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(strip(page)).toBeVisible();

  // 開閉は、ブックの変更ではない
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
  const after = await status.getAttribute("data-status");
  await strip(page).getByRole("button", { name: "右サイドパネルを開く" }).click();
  await rightPanel(page).getByRole("button", { name: "右サイドパネルを閉じる" }).click();
  await expect(status).toHaveAttribute("data-status", after ?? "");
  expect(after).toBe(before);
  expect(await headerButton(page, "元に戻す").isDisabled()).toBe(undoDisabled);
});

test("全文で書きかけのまま列名に移ると、先にそのセルへ確定する。別のセルに移って戻っても、別のセルには入らない", async ({ page }) => {
  await clickHeader(page, 1);
  await clickCell(page, 0, 1);
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await textInput(page).click();
  await textInput(page).fill("書きかけ");
  const header = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(1)!);
  await page.mouse.dblclick((header.left + header.right) / 2, header.bottom - 14);
  await expect(page.getByRole("textbox", { name: "列名の変更" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect.poll(() => cellText(page, 0, 1)).toBe("書きかけ");

  await clickCell(page, 1, 1);
  await expect(textInput(page)).toHaveValue("短いメモ");
  expect(await cellText(page, 1, 1)).toBe("短いメモ");
  expect(await cellText(page, 0, 1)).toBe("書きかけ");
});

test("列名の編集で Esc を押すとパネルを閉じずに表へ戻る", async ({ page }) => {
  await clickHeader(page, 0);
  const header = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(0)!);
  await page.mouse.dblclick((header.left + header.right) / 2, header.bottom - 14);
  await expect(page.getByRole("textbox", { name: "列名の変更" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rightPanel(page)).toBeVisible();
  // 表にフォーカスが戻り、↓ で選択が動く
  const before = (await selection(page)).anchor.row;
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await selection(page)).anchor.row).toBe(before + 1);
});

test("読み取り専用のテーブルでも、右サイドパネルで選択中のテキストを読める", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /メモ/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await expect(page.getByTestId("read-only")).toBeVisible();
  await clickCell(page, 0, 1);
  await page.getByTestId("panel-expand").click();
  await expect(textInput(page)).toHaveValue("1行目\n2行目");
  await expect(textInput(page)).toHaveAttribute("readonly", "");
  await clickCell(page, 1, 1);
  await expect(textInput(page)).toHaveValue("短いメモ");
});

test("定数の設定では列の設定とセルの値を隠し、戻ると選択中のセルの値を表示する", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const panel = rightPanel(page);
  const heading = panel.getByRole("heading", { name: "定数の設定" });
  const back = panel.getByRole("button", { name: "戻る", exact: true });
  await expect(heading).toBeVisible();
  await expect(page.getByTestId("constant-panel")).toBeVisible();
  await expect(columnPanel(page)).toHaveCount(0);
  await expect(textPanel(page)).toHaveCount(0);

  await clickCell(page, 1, 1);
  await expect(textPanel(page)).toHaveCount(0);
  await expect(heading).toBeVisible();
  await back.click();
  await expect(textInput(page)).toHaveValue("短いメモ");
  await expect(columnPanel(page)).toBeHidden();
  await expect(textPanel(page)).toBeVisible();
  await expect(page.getByTestId("constant-panel")).toHaveCount(0);

  await page.locator(".constant-item").click();
  await expect(heading).toBeVisible();
  await expect(textPanel(page)).toHaveCount(0);
  await page.getByTestId("panel-collapse").click();
  await page.getByTestId("panel-expand").click();
  await expect(heading).toBeVisible();
  await back.press("Enter");
  await expect(columnPanel(page)).toBeHidden();
  await expect(textPanel(page)).toBeVisible();
});
