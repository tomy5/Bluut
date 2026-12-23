import { expect, test, type Page } from "../fixtures";
import { cellCenter, cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../helpers";

// 使えないボタンは、押しても操作をせず、理由を下の欄に出す。キーボードでも移れて、理由を読める
const DATA = "支店,金額\n東京,1200\n大阪,300\n";
const W = [120, 120];
const notice = (page: Page) => page.getByTestId("notice");

test.beforeEach(async ({ page }) => {
  // 以前クイックアクセスに登録した操作は、ホームから外れても使える。
  await page.addInitScript(() => localStorage.setItem("bluut.quickAccess", JSON.stringify(["copy", "cut", "paste"])));
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

test("リボンの使えないボタンを押すと、表を変えずに理由を出す。Tab で移って Enter でも同じ", async ({ page }) => {
  const thousands = await ribbonButton(page, "桁区切り");
  await expect(thousands).toBeDisabled();
  await expect(thousands).toHaveAccessibleDescription("桁区切りは数値の列で切り替えられます。通貨の列はいつも区切ります");
  // リボンのタブを押したので、表を選び直してから
  await clickCell(page, 0, 0, W);
  const reason = "桁区切りを付ける：桁区切りは数値の列で切り替えられます。通貨の列はいつも区切ります";
  await thousands.click({ force: true });
  await expect(notice(page)).toHaveText(reason);
  // 押しても表からフォーカスを奪わないので、続けて表を矢印で動ける
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.selection.anchor.row)).toBe(1);

  // ほかの知らせに変えてから、キーボードで
  const percent = await ribbonButton(page, "パーセント");
  await thousands.focus();
  await page.keyboard.press("Tab");
  await expect(percent).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(notice(page)).toHaveText("% で表示する：% の表示は数値の列で切り替えられます");
  await expect(percent).toHaveAttribute("aria-pressed", "false");
});

test("読み取り専用のテーブルでは、使えないボタンと右クリックの項目を押しても値が変わらず、理由を出す", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /売上/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await clickCell(page, 0, 0, W);
  await page.getByRole("toolbar", { name: "クイックアクセスツールバー" }).getByRole("button", { name: "切り取り" }).click({ force: true });
  await expect(notice(page)).toHaveText(/^切り取り：「売上」は読み取り専用なので変更できません/);
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(notice(page)).toHaveText(/^下に行を追加：「売上」は読み取り専用/);
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");

  const cell = await cellCenter(page, 0, 0, W);
  await page.mouse.click(cell.x, cell.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "セルのメニュー" });
  await menu.getByRole("menuitem", { name: "上に行を挿入" }).click({ force: true });
  await expect(menu).toHaveCount(0);
  await expect(notice(page)).toHaveText(/^上に行を挿入：「売上」は読み取り専用/);
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  expect(await cellText(page, 0, 0)).toBe("東京");
});

test("右クリックのメニューは使える項目から始まり、↑↓ で使えない項目にも移れて、Enter で理由を出す", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /売上/ }).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "テーブルのメニュー" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  const down = menu.getByRole("menuitem", { name: "下へ移動" });
  await expect(down).toBeDisabled();
  const key = await page.evaluate(() => /Mac/.test(navigator.platform) ? "⇧⌥⌘↓" : "Ctrl+Alt+Shift+↓");
  await expect(down).toHaveAttribute("title", key);
  await expect(down).toHaveAttribute("aria-description", "一番下のテーブルです");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await expect(down).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(notice(page)).toHaveText("下へ移動：一番下のテーブルです");
});

test("「操作を探す」の使えない操作も、押すか Enter で選ぶと、閉じて理由を出す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  const reason = "桁区切りを付ける：桁区切りは数値の列で切り替えられます。通貨の列はいつも区切ります";
  const palette = page.getByRole("dialog", { name: "操作を探す" });
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("桁区切りを付ける");
  const option = palette.getByRole("option", { name: /桁区切りを付ける/ });
  await expect(option).toBeDisabled();
  await expect(option).toHaveAttribute("title", /^(⌥⌘5|Ctrl\+Alt\+5)$/);
  await expect(option).toHaveAttribute("aria-description", /^桁区切りは数値の列で切り替えられます/);
  await option.click({ force: true });
  await expect(palette).toHaveCount(0);
  await expect(notice(page)).toHaveText(reason);

  // ほかの知らせに変えてから、キーボードで
  await (await ribbonButton(page, "パーセント")).click({ force: true });
  await expect(notice(page)).not.toHaveText(reason);
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("桁区切りを付ける");
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette).toHaveCount(0);
  await expect(notice(page)).toHaveText(reason);
});

test("右下の拡大は、一番大きくすると理由を出す", async ({ page }) => {
  const zoomIn = page.getByRole("group", { name: "表示倍率" }).getByRole("button", { name: "拡大" });
  for (let i = 0; i < 10; i++) await zoomIn.click();
  await expect(zoomIn).toHaveAttribute("title", /^拡大（(⌘\+|Ctrl\+=)）\nこれ以上は拡大できません$/);
  await zoomIn.click({ force: true });
  await expect(notice(page)).toHaveText("拡大：これ以上は拡大できません");
  await expect(page.getByTestId("zoom-value")).toHaveText("200%");
});

test("最後の1列をショートカットで削除しようとすると理由を出す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyR");
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 1列");
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyR");
  await expect(page.getByTestId("error")).toContainText("すべての列は削除できません");
});

// 文字が同じでも、ダイアログを閉じた後に常設の通知領域へ毎回新しい通知を届ける。
test("「操作を探す」で同じ無効な操作を続けて選んでも、閉じた後に毎回読み上げを更新する", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  const reason = "桁区切りを付ける：桁区切りは数値の列で切り替えられます。通貨の列はいつも区切ります";
  const live = page.locator('footer [role="status"][aria-atomic="true"]');
  await expect(live).toHaveCount(1);
  const readings: string[] = [];
  await page.exposeFunction("recordReading", (text: string) => readings.push(text));
  await live.evaluate((region) => {
    let closed = false;
    new MutationObserver(() => {
      if (document.querySelector('[role="dialog"]')) closed = false;
      else requestAnimationFrame(() => { closed = true; });
    }).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(() => {
      if (region.textContent) (window as Window & { recordReading?: (s: string) => void }).recordReading?.(
        closed ? region.textContent : "ダイアログ終了と同時",
      );
    }).observe(region, { childList: true, characterData: true, subtree: true });
  });
  for (const count of [1, 2]) {
    await page.keyboard.press("ControlOrMeta+KeyK");
    const input = page.getByRole("combobox", { name: "操作を探す" });
    await input.fill("桁区切りを付ける");
    await expect(page.getByRole("option", { name: /桁区切りを付ける/ })).toBeDisabled();
    await input.press("Enter");
    await expect(page.getByTestId("cell-editor")).toBeFocused();
    await expect(notice(page)).toHaveText(reason);
    await expect(notice(page)).toHaveAttribute("aria-hidden", "true");
    await expect.poll(() => readings).toEqual(Array(count).fill("この操作は使えません：" + reason));
  }
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.getByRole("combobox", { name: "操作を探す" }).press("Escape");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  expect(readings).toHaveLength(2);
});
