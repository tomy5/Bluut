import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, selection, waitForGridDrawn } from "../helpers";

// 右パネルのタブ（ディスカッション #109）：「列の設定」「全文」を切り替える。定数の設定は専用画面で開く。
// 初めは閉じておく。テキストの列に移っても、タブも開閉も変えない。

// 件名（テキスト）・メモ（改行を含むテキスト）・数量（数値）
const W = [160, 160, 120];
const DATA = '件名,メモ,数量\n見積,"1行目\n2行目",3\n請求,短いメモ,5\n納品,"上\n中\n下",7\n';

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
// 「閉じた右パネル」にも部分一致しないよう、名前は完全一致で探す
const rightPanel = (page: Page) => page.getByRole("complementary", { name: "右パネル", exact: true });
const strip = (page: Page) => page.getByRole("complementary", { name: "閉じた右パネル" });
const tab = (page: Page, name: string) => rightPanel(page).getByRole("tab", { name, exact: true });
const textInput = (page: Page) => page.getByTestId("text-panel-input");
const columnPanel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const textPanel = (page: Page) => page.getByRole("complementary", { name: "全文" });

/** 列の見出し（ヘッダーの高さ 48px の中ほど）を押す */
async function clickHeader(page: Page, col: number) {
  const box = (await grid(page).boundingBox())!;
  const x = box.x + 48 + W.slice(0, col).reduce((a, b) => a + b, 0) + W[col]! / 2;
  await page.mouse.click(x, box.y + 34);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
});

test("初めは閉じている。列の見出しを押すと「列の設定」のタブで開き、タブで「全文」に切り替わる。「×」はない", async ({ page }) => {
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).getByRole("button", { name: "右パネルを開く" })).toHaveAttribute("aria-expanded", "false");
  await expect(rightPanel(page)).toHaveCount(0);
  // テキストの列のセルを押しても、閉じたまま
  await clickCell(page, 0, 1, W);
  await expect(rightPanel(page)).toHaveCount(0);

  await clickHeader(page, 1);
  await expect(rightPanel(page)).toBeVisible();
  await expect(tab(page, "列の設定")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "全文")).toHaveAttribute("aria-selected", "false");
  await expect(columnPanel(page)).toBeVisible();
  // 通常のタブは列の設定と全文だけ
  await expect(rightPanel(page).getByRole("tab")).toHaveCount(2);
  // タブごとに閉じるボタンは置かない
  await expect(rightPanel(page).getByRole("button", { name: /閉じる/ })).toHaveCount(1);
  await expect(rightPanel(page).getByRole("button", { name: "右パネルを閉じる" })).toHaveAttribute("aria-expanded", "true");

  await tab(page, "全文").click();
  await expect(tab(page, "全文")).toHaveAttribute("aria-selected", "true");
  await expect(columnPanel(page)).toHaveCount(0);
  await expect(textInput(page)).toHaveValue("1行目\n2行目");
  await expect(await ribbonButton(page, "全文")).toHaveAttribute("aria-pressed", "true");
});

test("テキストの列に移っても、選んでいたタブは変わらない。⌥⌘P では「全文」のタブで開く", async ({ page }) => {
  await clickHeader(page, 2);
  await expect(tab(page, "列の設定")).toHaveAttribute("aria-selected", "true");
  await clickCell(page, 0, 1, W);
  await clickCell(page, 1, 0, W);
  await expect(tab(page, "列の設定")).toHaveAttribute("aria-selected", "true");
  await expect(textPanel(page)).toHaveCount(0);

  // 「全文」のタブで、数値の列のセルも読むだけで見られる
  await tab(page, "全文").click();
  await clickCell(page, 1, 2, W);
  await expect(textInput(page)).toHaveValue("5");
  await expect(textInput(page)).toHaveAttribute("readonly", "");
  await clickCell(page, 2, 1, W);
  await expect(textInput(page)).toHaveValue("上\n中\n下");

  // 閉じてから ⌥⌘P を押すと、「全文」のタブで開く
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await expect(strip(page)).toBeVisible();
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await expect(tab(page, "全文")).toHaveAttribute("aria-selected", "true");
});

test("ボタンで閉じると 24px の欄になって表が広がり、開くと閉じる前のタブに戻る。読み込み直しても残り、保存の状態は変わらない", async ({ page }) => {
  const status = page.getByTestId("save-status");
  const before = await status.getAttribute("data-status");
  const undoDisabled = await (await ribbonButton(page, "元に戻す")).isDisabled();

  await clickHeader(page, 1);
  await tab(page, "全文").click();
  const narrow = (await grid(page).boundingBox())!.width;
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await expect(rightPanel(page)).toHaveCount(0);
  expect(Math.round((await strip(page).boundingBox())!.width)).toBeLessThanOrEqual(24);
  await expect.poll(async () => (await grid(page).boundingBox())!.width).toBeGreaterThan(narrow + 200);

  await strip(page).getByRole("button", { name: "右パネルを開く" }).click();
  await expect(tab(page, "全文")).toHaveAttribute("aria-selected", "true");

  // 開いたまま読み込み直すと、開いて「全文」のタブで始まる
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(tab(page, "全文")).toHaveAttribute("aria-selected", "true");
  // 閉じて読み込み直すと、閉じたまま始まる
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(strip(page)).toBeVisible();

  // 開閉もタブの切り替えも、ブックの変更ではない
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
  const after = await status.getAttribute("data-status");
  await strip(page).getByRole("button", { name: "右パネルを開く" }).click();
  await tab(page, "列の設定").click();
  await tab(page, "全文").click();
  await rightPanel(page).getByRole("button", { name: "右パネルを閉じる" }).click();
  await expect(status).toHaveAttribute("data-status", after ?? "");
  expect(after).toBe(before);
  expect(await (await ribbonButton(page, "元に戻す")).isDisabled()).toBe(undoDisabled);
});

test("全文で書きかけのままタブを切り替えると、先にそのセルへ確定する。別のセルに移って戻っても、別のセルには入らない", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("Alt+ControlOrMeta+p");
  await textInput(page).click();
  await textInput(page).fill("書きかけ");
  await tab(page, "列の設定").click();
  await expect(tab(page, "列の設定")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => cellText(page, 0, 1)).toBe("書きかけ");

  await clickCell(page, 1, 1, W);
  await tab(page, "全文").click();
  await expect(textInput(page)).toHaveValue("短いメモ");
  expect(await cellText(page, 1, 1)).toBe("短いメモ");
  expect(await cellText(page, 0, 1)).toBe("書きかけ");
});

test("タブは ← → で移って選べ、選んでいるタブが読み上げで分かる。Esc ではパネルを閉じず、表に戻る", async ({ page }) => {
  await clickHeader(page, 0);
  await tab(page, "列の設定").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "全文")).toBeFocused();
  await expect(tab(page, "全文")).toHaveAttribute("aria-selected", "true");
  await expect(rightPanel(page).getByRole("tabpanel")).toHaveAccessibleName("全文");
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "列の設定")).toBeFocused();
  await expect(tab(page, "列の設定")).toHaveAttribute("aria-selected", "true");

  // 列の設定の中で Esc を押すと、表に戻る。パネルは開いたまま
  await columnPanel(page).getByRole("textbox", { name: "列名" }).focus();
  await page.keyboard.press("Escape");
  await expect(columnPanel(page)).toBeVisible();
  // 表にフォーカスが戻り、↓ で選択が動く
  const before = (await selection(page)).anchor.row;
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await selection(page)).anchor.row).toBe(before + 1);
});

test("定数の設定では通常のタブを隠す。セルを移っても残り、戻ると元のタブを選択する", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const panel = rightPanel(page);
  const heading = panel.getByRole("heading", { name: "定数の設定" });
  const back = panel.getByRole("button", { name: "戻る", exact: true });
  await expect(heading).toBeVisible();
  await expect(page.getByTestId("constant-panel")).toBeVisible();
  await expect(panel.getByRole("tablist")).toHaveCount(0);
  await expect(panel.getByRole("tab")).toHaveCount(0);
  await expect(panel.getByRole("tabpanel")).toHaveCount(0);

  await clickCell(page, 1, 1, W);
  await expect(heading).toBeVisible();
  await back.click();
  await expect(tab(page, "列の設定")).toBeFocused();
  await expect(panel.getByRole("tab")).toHaveCount(2);
  await expect(page.getByTestId("constant-panel")).toHaveCount(0);

  await tab(page, "全文").click();
  await page.locator(".constant-item").click();
  await expect(heading).toBeVisible();
  await expect(textPanel(page)).toHaveCount(0);
  await page.getByTestId("panel-collapse").click();
  await page.getByTestId("panel-expand").click();
  await expect(heading).toBeVisible();
  await back.press("Enter");
  await expect(tab(page, "全文")).toBeFocused();
  await expect(textPanel(page)).toBeVisible();
});
