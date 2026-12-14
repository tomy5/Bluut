import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../helpers";

// 件名（テキスト）・メモ（改行を含むテキスト）・数量（数値）
const W = [160, 160, 120];
const DATA = '件名,メモ,数量\n見積,"1行目\n2行目",3\n請求,短いメモ,5\n納品,"上\n中\n下",7\n';

const drawn = (page: Page, row: number, col: number) =>
  page.evaluate(([r, c]) => window.__frogel!.grid!.cellDrawnText(r!, c!), [row, col]);
const panel = (page: Page) => page.getByRole("complementary", { name: "全文" });
const rightPanel = (page: Page) => page.getByRole("complementary", { name: "右パネル", exact: true });
const panelInput = (page: Page) => page.getByTestId("text-panel-input");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
});

test("表の中では改行を「↵」にして1行で見せ、「全文」のパネルで全文を読み書きする", async ({ page }) => {
  await expect.poll(() => drawn(page, 0, 1)).toBe("1行目↵2行目");
  await expect.poll(() => drawn(page, 2, 1)).toBe("上↵中↵下");

  // 「全文」で開くと、選んでいるセルの全文が出る。上下に移ると中身も変わる
  // テキストの列のセルを押しても自動では開かない。「全文」で開く（ボタンも押した見た目になる。ディスカッション #109）
  await clickCell(page, 0, 1, W);
  await expect(panel(page)).toHaveCount(0);
  const button = await ribbonButton(page, "全文");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(panelInput(page)).toHaveValue("1行目\n2行目");
  await clickCell(page, 1, 1, W);
  await page.keyboard.press("ArrowDown");
  await expect(panelInput(page)).toHaveValue("上\n中\n下");

  // パネルで書き換えて ⌘Enter（Ctrl+Enter）で確定。表に戻る
  await panelInput(page).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("追記");
  await expect(panel(page)).toHaveAttribute("data-dirty", "true");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 2, 1)).toBe("上\n中\n下\n追記");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  // 元に戻すは1回で戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 2, 1)).toBe("上\n中\n下");
  await expect(panelInput(page)).toHaveValue("上\n中\n下");

  // Esc で書きかけを捨てる
  await panelInput(page).click();
  await page.keyboard.type("捨てる");
  await page.keyboard.press("Escape");
  await expect(panelInput(page)).toHaveValue("上\n中\n下");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  expect(await cellText(page, 2, 1)).toBe("上\n中\n下");

  // パネルの外（ほかのセル）を押すと、書いていたセルに確定する
  await panelInput(page).click();
  await page.keyboard.type("！");
  await clickCell(page, 0, 0, W);
  await expect.poll(() => cellText(page, 2, 1)).toBe("上\n中\n下！");
  await expect(panelInput(page)).toHaveValue("見積");

  // 数値の列に移っても閉じない。読むだけ
  await clickCell(page, 0, 2, W);
  await expect(panelInput(page)).toHaveValue("3");
  await expect(panelInput(page)).toHaveAttribute("readonly", "");
  await expect(panel(page)).toContainText("テキストの列だけ、ここで書けます");

  // ショートカットで閉じる
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(panel(page)).toBeHidden();
  await expect(button).toHaveAttribute("aria-pressed", "false");
});

test("入力中の Alt+Enter は右のパネルに移って続きを書く。改行を含むセルの F2 もパネルで編集する", async ({ page }) => {
  // 入力中の Alt+Enter：打った文字の続きに改行を足してパネルへ
  await clickCell(page, 1, 0, W);
  await page.keyboard.type("新しい件名");
  await page.keyboard.press("Alt+Enter");
  await expect(panel(page)).toBeVisible();
  await expect(panelInput(page)).toBeFocused();
  await expect(panelInput(page)).toHaveValue("新しい件名\n");
  await page.keyboard.type("2行目");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("新しい件名\n2行目");
  await expect.poll(() => drawn(page, 1, 0)).toBe("新しい件名↵2行目");

  // Ctrl+Enter も同じ
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("メモ");
  await page.keyboard.press("Control+Enter");
  await expect(panelInput(page)).toBeFocused();
  await expect(panelInput(page)).toHaveValue("メモ\n");
  await page.keyboard.press("Escape");
  expect(await cellText(page, 1, 1)).toBe("短いメモ");

  // 数値の列では改行できない（理由を出す）
  await clickCell(page, 1, 2, W);
  await page.keyboard.type("9");
  await page.keyboard.press("Alt+Enter");
  await expect(page.getByRole("alert").filter({ hasText: "改行はテキストの列でだけ使えます" })).toBeVisible();
  await page.keyboard.press("Escape");

  // 改行を含むセルで F2 を押すと、パネルで編集する（Enter は下へ移る）
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("F2");
  await expect(panelInput(page)).toBeFocused();
  await expect(panelInput(page)).toHaveValue("1行目\n2行目");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cell-editor")).toBeFocused();

  // 打ち始めは、セルの中でそのまま上書きする
  await page.keyboard.type("上書き");
  await expect(page.getByTestId("cell-editor")).toHaveValue("上書き");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("上書き");
});

test("左の境界線を引っ張ると、右パネルの幅が変わる。上限は窓の幅の半分", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+p");
  // 見出しに「全文」や「1行目・メモ」の文字は出さない（「全文」はタブの名前だけ）
  await expect(panel(page).getByRole("heading")).toHaveCount(0);
  const width = async () => Math.round((await rightPanel(page).boundingBox())!.width);
  expect(await width()).toBe(320);
  const handle = (await page.getByTestId("panel-resizer").boundingBox())!;
  const y = handle.y + handle.height / 2;
  // 左へ200px引くと、200px広がる
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - 200, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(520);
  // 左へ大きく引いても、窓の幅の半分より広くはならない
  const viewport = page.viewportSize()!;
  const h1 = (await page.getByTestId("panel-resizer").boundingBox())!;
  await page.mouse.move(h1.x + h1.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(h1.x - 1000, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(Math.floor(viewport.width / 2));
  // 右へ大きく引いても、240px より狭くはならない
  const h2 = (await page.getByTestId("panel-resizer").boundingBox())!;
  await page.mouse.move(h2.x + h2.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(h2.x + 1000, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(240);
  // ← → でも変えられる
  await page.getByTestId("panel-resizer").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(width).toBe(256);
  // 閉じて開き直しても、幅は覚えている。タブを切り替えても同じ幅
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(panel(page)).toBeHidden();
  await (await ribbonButton(page, "全文")).click();
  await expect.poll(width).toBe(256);
  await rightPanel(page).getByRole("tab", { name: "列の設定" }).click();
  await expect.poll(width).toBe(256);
});

test("書きかけの全文は、閉じる前に確定する", async ({ page }) => {
  await clickCell(page, 1, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await panelInput(page).click();
  await panelInput(page).fill("書きかけ");
  await rightPanel(page).getByTestId("panel-collapse").click();
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(() => cellText(page, 1, 1)).toBe("書きかけ");
});

test("全文の入力中に右パネルをキーで閉じると、そのセルに確定して表に戻り、開き直すと編集結果を読める", async ({ page }) => {
  await clickCell(page, 1, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(panelInput(page)).toHaveValue("短いメモ");
  await panelInput(page).click();
  await expect(panelInput(page)).toBeFocused();
  await panelInput(page).fill("追記前\n追記後");
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(rightPanel(page)).toBeHidden();
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await expect.poll(() => cellText(page, 1, 1)).toBe("追記前\n追記後");
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(panelInput(page)).toHaveValue("追記前\n追記後");
});

test("全文が上限を超えるとキーで閉じず、直した内容だけを確定し、開き直しても下書きに戻らない", async ({ page }) => {
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("下書き");
  await page.keyboard.press("Alt+Enter");
  const input = panelInput(page);
  await expect(input).toHaveValue("下書き\n");
  await input.fill("a".repeat(100_001));
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(panel(page).getByRole("alert")).toContainText("1セルに入るのは100,000字までです");
  await expect(input).toBeFocused();
  expect(await input.evaluate((el: HTMLTextAreaElement) => el.value.length)).toBe(100_001);
  expect(await cellText(page, 1, 1)).toBe("短いメモ");

  await input.fill("修正済み");
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(rightPanel(page)).toBeHidden();
  await expect.poll(() => cellText(page, 1, 1)).toBe("修正済み");
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(input).toHaveValue("修正済み");
});
