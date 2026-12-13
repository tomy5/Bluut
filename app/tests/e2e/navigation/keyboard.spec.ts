import { expect, test } from "@playwright/test";
import { SMALL_CSV, activeTable, importCsv, openApp, ribbonButton, selection, waitForGridDrawn } from "../helpers";

// すべての操作をキーボードだけで行える：ショートカットキーと「操作を探す」（⌘K / Ctrl+K）

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
});

const rowsOf = (page: import("@playwright/test").Page) => page.getByTestId("table-size");

test("ボタンにマウスを当てると、名前で分かるボタンはショートカットキーだけ、分からないことがあるボタンは説明も出る", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  await expect(await ribbonButton(page, "新規")).toHaveAttribute("title", isMac ? "⌥⌘N" : "Ctrl+Alt+N");
  await expect(await ribbonButton(page, "下に行を追加")).toHaveAttribute("title", isMac ? "⌥⌘G" : "Ctrl+Alt+G");
  // ショートカットキーのないボタンには何も出さない
  await expect(await ribbonButton(page, "ショートカットキー")).not.toHaveAttribute("title");
  // 名前から分からないこと（保存のしかた）は説明する
  await expect(await ribbonButton(page, "保存")).toHaveAttribute("title", isMac ? "Frogel 形式のファイルをダウンロード\n⌘S" : "Frogel 形式のファイルをダウンロード\nCtrl+S");
  // 使えないときも理由と一緒にキーを出す
  await expect(await ribbonButton(page, "元に戻す")).toHaveAttribute("title", isMac ? "元に戻す操作はありません\n⌘Z" : "元に戻す操作はありません\nCtrl+Z");
});

test("左右のパネルを個別に開閉でき、ボタンの説明とヘルプに同じキーが出る", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const leftKey = isMac ? "⌥⌘1" : "Ctrl+Alt+1";
  const rightKey = isMac ? "⌥⌘2" : "Ctrl+Alt+2";
  const left = page.getByTestId("sidebar-toggle");
  const right = page.getByTestId("panel-expand");
  await expect(left).toHaveAttribute("title", `左パネルを閉じる（${leftKey}）`);
  await expect(right).toHaveAttribute("title", `右パネルを開く（${rightKey}）`);

  await page.keyboard.press("ControlOrMeta+Alt+Digit1");
  await expect(left).toHaveAttribute("title", `左パネルを開く（${leftKey}）`);
  await expect(right).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(page.getByTestId("panel-collapse")).toHaveAttribute("title", `右パネルを閉じる（${rightKey}）`);
  await expect(left).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ControlOrMeta+Alt+Digit1");
  await expect(left).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("panel-collapse")).toBeVisible();

  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog", { name: "ショートカットキー" });
  await expect(dialog.getByRole("row", { name: /左パネルを開く・閉じる/ })).toContainText(leftKey);
  await expect(dialog.getByRole("row", { name: /右パネルを開く・閉じる/ })).toContainText(rightKey);
});

test("直接保存できないときはショートカット一覧にもダウンロードの形式とキーを表示する", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const download = await ribbonButton(page, "ダウンロード");
  await expect(download).toHaveAttribute("title", isMac ? /⌥⌘S \/ ⇧⌘S/ : /Ctrl\+Alt\+S \/ Ctrl\+Shift\+S/);
  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog", { name: "ショートカットキー" });
  await expect(dialog.getByRole("row", { name: /^名前を付けて保存/ })).toHaveCount(0);
  await expect(dialog.getByRole("row", { name: /^Frogel 形式のファイルをダウンロード/ })).toContainText(isMac ? "⌘S" : "Ctrl+S");
  const formats = dialog.getByRole("row", { name: /^ダウンロード/ });
  await expect(formats).toContainText(isMac ? "⌥⌘S" : "Ctrl+Alt+S");
  await expect(formats).toContainText(isMac ? "⇧⌘S" : "Ctrl+Shift+S");
});

test("ヘルプのボタンにフォーカスがあるときは背後の表の編集を取り消さない", async ({ page }) => {
  await page.keyboard.type("2026-12-15");
  await page.keyboard.press("Enter");
  const undo = await ribbonButton(page, "元に戻す");
  await expect(undo).toBeEnabled();
  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog", { name: "ショートカットキー" });
  await dialog.getByRole("button", { name: "閉じる" }).focus();
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(await ribbonButton(page, "元に戻す")).toBeEnabled();
  await expect(await ribbonButton(page, "やり直す")).toBeDisabled();
});

test("「操作を探す」で名前を打って Enter で実行する。Esc で閉じる", async ({ page }) => {
  await expect(rowsOf(page)).toHaveText("5行 × 4列");
  await page.keyboard.press("ControlOrMeta+KeyK");
  const palette = page.getByRole("dialog", { name: "操作を探す" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("下に 行を追加");
  await expect(palette.getByRole("option", { selected: true })).toContainText("下に行を追加");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(rowsOf(page)).toHaveText("6行 × 4列");

  // 合うものがなければそう出す。Esc で閉じる
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("かきくけこ");
  await expect(palette).toContainText("「かきくけこ」に合う操作はありません");
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  // 上の「操作を探す」ボタンからも開ける。ショートカットキーのない操作（テーブルの名前の変更）も選べる
  await page.getByRole("button", { name: /操作を探す/ }).click();
  await page.keyboard.type("テーブルの名前");
  await page.keyboard.press("Enter");
  const input = page.getByRole("textbox", { name: "テーブル名の変更" });
  await expect(input).toBeFocused();
  await input.fill("売上");
  await page.keyboard.press("Enter");
  await expect(activeTable(page)).toHaveText("売上");
});

test("ショートカットキーで、行・列・テーブルを操作する", async ({ page }) => {
  await expect(rowsOf(page)).toHaveText("5行 × 4列");
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(rowsOf(page)).toHaveText("6行 × 4列");
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyG");
  await expect(rowsOf(page)).toHaveText("5行 × 4列");

  // 新しいテーブルを作り、前後のテーブルへ移る
  await page.keyboard.press("ControlOrMeta+Alt+KeyT");
  await expect(activeTable(page)).toHaveText("テーブル1");
  await page.keyboard.press("ControlOrMeta+Alt+ArrowUp");
  await expect(activeTable(page)).toHaveText("sales-small");
  await page.keyboard.press("ControlOrMeta+Alt+ArrowDown");
  await expect(activeTable(page)).toHaveText("テーブル1");
});

test("⌥⌘E で列の設定へ移り、Esc で表に戻る", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+KeyE");
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await expect(panel).toBeVisible();
  await expect(panel.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  // Esc ではパネルを閉じない
  await expect(panel).toBeVisible();

  // 表にフォーカスが戻り、矢印で選択が動く
  const before = (await selection(page)).anchor.row;
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await selection(page)).anchor.row).toBe(before + 1);
});

test("入力中にショートカットキーを押すと、入力を確定してから実行する。型に合わなければ実行しない", async ({ page }) => {
  const editor = page.getByRole("textbox", { name: "セルの入力" });
  // 日付の列に日付でない値：確定できないので、テーブルは作らない
  await page.keyboard.press("F2");
  await expect(editor).not.toHaveClass(/idle/);
  await expect(editor).not.toHaveValue("");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("あした");
  await page.keyboard.press("ControlOrMeta+Alt+KeyT");
  await expect(page.locator(".edit-error")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // 文字の列（支店）なら確定してから作る
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("F2");
  await expect(editor).not.toHaveClass(/idle/);
  await expect(editor).not.toHaveValue("");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("確定する値");
  await page.keyboard.press("ControlOrMeta+Alt+KeyT");
  await expect(activeTable(page)).toHaveText("テーブル1");
  await page.keyboard.press("ControlOrMeta+Alt+ArrowUp");
  await expect(activeTable(page)).toHaveText("sales-small");
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.cellText(0, 1))).toBe("確定する値");
});
