import { expect, test, type Page } from "../fixtures";
import { cellText, cellCenter, clickCell, csv, importCsv, openApp, ribbonButton, selection, waitForGridDrawn } from "../helpers";

// 右パネルでは上に列の設定、下に全文を表示する。定数の設定は専用画面で開く。
// 初めは閉じておく。テキストの列に移っても、自動で開かない。

// 件名（テキスト）・メモ（改行を含むテキスト）・数量（数値）
const DATA = '件名,メモ,数量\n見積,"1行目\n2行目",3\n請求,短いメモ,5\n納品,"上\n中\n下",7\n';

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
// 「閉じた右パネル」にも部分一致しないよう、名前は完全一致で探す
const rightPanel = (page: Page) => page.getByRole("complementary", { name: "右パネル", exact: true });
const strip = (page: Page) => page.getByRole("complementary", { name: "閉じた右パネル" });
const textInput = (page: Page) => page.getByTestId("text-panel-input");
const columnPanel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const textPanel = (page: Page) => page.getByRole("complementary", { name: "セルの値" });

/** 列の見出し（ヘッダーの高さ 48px の中ほど）を押す */
async function clickHeader(page: Page, col: number) {
  const box = (await grid(page).boundingBox())!;
  const { x } = await cellCenter(page, 0, col);
  await page.mouse.click(x, box.y + 34);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
});

test("初めは閉じている。列の見出しを押すと上半分に列の設定、下半分に全文が表示される", async ({ page }) => {
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).getByRole("button", { name: "右パネルを開く" })).toHaveAttribute("aria-expanded", "false");
  await expect(rightPanel(page)).toHaveCount(0);
  // テキストの列のセルを押しても、閉じたまま
  await clickCell(page, 0, 1);
  await expect(rightPanel(page)).toHaveCount(0);

  await clickHeader(page, 1);
  await expect(rightPanel(page)).toBeVisible();
  await expect(rightPanel(page).getByRole("tab")).toHaveCount(0);
  await expect(rightPanel(page).getByRole("button", { name: "右パネルを閉じる" })).toHaveAttribute("aria-expanded", "true");
  await expect(columnPanel(page)).toBeVisible();
  await expect(textPanel(page)).toBeVisible();
  const upper = (await columnPanel(page).boundingBox())!;
  const lower = (await textPanel(page).boundingBox())!;
  expect(upper.y + upper.height).toBeLessThanOrEqual(lower.y + 1);
  expect(upper.height / (upper.height + lower.height)).toBeGreaterThan(0.45);
  expect(upper.height / (upper.height + lower.height)).toBeLessThan(0.55);
  await expect(columnPanel(page).getByRole("combobox", { name: "データ型" })).toHaveValue("text");
  await expect(columnPanel(page)).not.toContainText(/グループ化|列の固定|この列まで固定/);
  await expect(textInput(page)).toHaveValue("1行目\n2行目");
  await page.getByRole("tab", { name: "表示", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: "全文", exact: true })).toHaveCount(0);
});

test("セル移動でデータ型と全文が同時に変わり、⌥⌘P で全文にフォーカスできる", async ({ page }) => {
  await clickHeader(page, 2);
  const type = columnPanel(page).getByRole("combobox", { name: "データ型" });
  await clickCell(page, 1, 2);
  await expect(type).toHaveValue("number");
  await expect(textInput(page)).toHaveValue("5");
  await expect(textInput(page)).toHaveAttribute("readonly", "");
  await clickCell(page, 2, 1);
  await expect(textInput(page)).toHaveValue("上\n中\n下");

  await expect(type).toHaveValue("text");
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await expect(textInput(page)).toBeFocused();

  // 閉じた状態からも全文に移動できる
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await expect(strip(page)).toBeVisible();
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await expect(textPanel(page)).toBeVisible();
});

test("ボタンで閉じると 24px の欄になって表が広がり、開くと列の設定と全文に戻る。読み込み直しても残り、保存の状態は変わらない", async ({ page }) => {
  const status = page.getByTestId("save-status");
  const before = await status.getAttribute("data-status");
  const undoDisabled = await (await ribbonButton(page, "元に戻す")).isDisabled();

  await clickHeader(page, 1);
  const narrow = (await grid(page).boundingBox())!.width;
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await expect(rightPanel(page)).toHaveCount(0);
  expect(Math.round((await strip(page).boundingBox())!.width)).toBeLessThanOrEqual(24);
  await expect.poll(async () => (await grid(page).boundingBox())!.width).toBeGreaterThan(narrow + 200);

  await strip(page).getByRole("button", { name: "右パネルを開く" }).click();
  await expect(textPanel(page)).toBeVisible();

  // 開いたまま読み込み直すと、両方とも表示される
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(textPanel(page)).toBeVisible();
  // 閉じて読み込み直すと、閉じたまま始まる
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(strip(page)).toBeVisible();

  // 開閉は、ブックの変更ではない
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
  const after = await status.getAttribute("data-status");
  await strip(page).getByRole("button", { name: "右パネルを開く" }).click();
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await expect(status).toHaveAttribute("data-status", after ?? "");
  expect(after).toBe(before);
  expect(await (await ribbonButton(page, "元に戻す")).isDisabled()).toBe(undoDisabled);
});

test("全文で書きかけのまま列名に移ると、先にそのセルへ確定する。別のセルに移って戻っても、別のセルには入らない", async ({ page }) => {
  await clickCell(page, 0, 1);
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await textInput(page).click();
  await textInput(page).fill("書きかけ");
  await columnPanel(page).getByRole("textbox", { name: "列名" }).click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("書きかけ");

  await clickCell(page, 1, 1);
  await expect(textInput(page)).toHaveValue("短いメモ");
  expect(await cellText(page, 1, 1)).toBe("短いメモ");
  expect(await cellText(page, 0, 1)).toBe("書きかけ");
});

test("列名の編集で Esc を押すとパネルを閉じずに表へ戻る", async ({ page }) => {
  await clickHeader(page, 0);
  // 列の設定の中で Esc を押すと、表に戻る。パネルは開いたまま
  await columnPanel(page).getByRole("textbox", { name: "列名" }).focus();
  await page.keyboard.press("Escape");
  await expect(columnPanel(page)).toBeVisible();
  // 表にフォーカスが戻り、↓ で選択が動く
  const before = (await selection(page)).anchor.row;
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await selection(page)).anchor.row).toBe(before + 1);
});

test("定数の設定では列の設定と全文を隠す。セルを移っても残り、戻ると両方を表示する", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const panel = rightPanel(page);
  const heading = panel.getByRole("heading", { name: "定数の設定" });
  const back = panel.getByRole("button", { name: "戻る", exact: true });
  await expect(heading).toBeVisible();
  await expect(page.getByTestId("constant-panel")).toBeVisible();
  await expect(columnPanel(page)).toHaveCount(0);
  await expect(textPanel(page)).toHaveCount(0);

  await clickCell(page, 1, 1);
  await expect(heading).toBeVisible();
  await back.click();
  await expect(columnPanel(page)).toBeVisible();
  await expect(textPanel(page)).toBeVisible();
  await expect(page.getByTestId("constant-panel")).toHaveCount(0);

  await page.locator(".constant-item").click();
  await expect(heading).toBeVisible();
  await expect(textPanel(page)).toHaveCount(0);
  await page.getByTestId("panel-collapse").click();
  await page.getByTestId("panel-expand").click();
  await expect(heading).toBeVisible();
  await back.press("Enter");
  await expect(columnPanel(page)).toBeVisible();
  await expect(textPanel(page)).toBeVisible();
});
