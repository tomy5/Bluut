import { expect, test } from "../fixtures";
import { COLUMN_NUMBER_Y, SMALL_CSV, activeTable, cellCenter, cellText, clickCell, importCsv, openApp, headerButton, ribbonButton, selection, waitForGridDrawn } from "../helpers";

// すべての操作をキーボードだけで行える：ショートカットキーと「操作を探す」（⌘K / Ctrl+K）

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
});

const rowsOf = (page: import("@playwright/test").Page) => page.getByTestId("table-size");

test("リボンのボタンには割り当てたキーだけを表示し、ヘルプでは「操作を探す」だけに表示する", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const mod = isMac ? "⌘" : "Ctrl+";
  const shift = isMac ? "⇧⌘" : "Ctrl+Shift+";
  const alt = isMac ? "⌥⌘" : "Ctrl+Alt+";
  const both = isMac ? "⇧⌥⌘" : "Ctrl+Alt+Shift+";
  const tabs = {
    ファイル: {
      新規: alt + "N", 開く: mod + "O", 取り込み: null, 履歴: null, サンプルを開く: both + "N", 保存: mod + "S",
      ダウンロード: alt + "S / " + shift + "S",
    },
    操作: {
      検索: mod + "F",
      詳細フィルター: null, 保存した条件: null, 集計表を作成: null, 重複を削除: both + "U", "1行目を見出しにする": both + "P",
    },
    表示: {
      桁区切り: alt + "5", パーセント: alt + "6",
      すべての列をグループ化: alt + "0", 行の縞: alt + "3", 列の縞: alt + "4",
      行と列の強調: alt + "X", 行と列を入れ替え: both + "X",
    },
    開発: { ユーザー定義関数: both + "F", マクロ: both + "M" },
    ヘルプ: {
      "Bluut について": null, 関数一覧: null, ショートカットキー: null,
      操作を探す: mod + "K", GitHub: null, 不具合を報告: null, バージョン: null,
    },
  };
  const menu = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  for (const [tab, shortcuts] of Object.entries(tabs)) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(menu.getByRole("button")).toHaveCount(Object.keys(shortcuts).length);
    for (const [name, key] of Object.entries(shortcuts)) {
      const button = menu.getByRole("button", { name, exact: true });
      await button.hover();
      if (key === null) await expect(button, name).not.toHaveAttribute("title");
      else await expect(button, name).toHaveAttribute("title", key);
    }
  }
  await (await ribbonButton(page, "履歴")).click();
  for (const [i, name] of ["履歴に残す", "履歴を表示", "履歴なしで保存"].entries()) {
    await expect(page.getByRole("menuitem", { name, exact: true })).toHaveAttribute("title", both + (i + 1));
  }
  await page.keyboard.press("Escape");
  await expect(await ribbonButton(page, "保存")).toHaveAttribute("aria-description", "Bluut 形式のファイルをダウンロード");
  await expect(headerButton(page, "元に戻す")).toHaveAttribute("aria-description", "元に戻す操作はありません");
});

test("ヘルプの旧キーを処理せず、一覧にも表示しない", async ({ page }) => {
  const open = await page.evaluateHandle(() => {
    const urls: string[] = [];
    window.open = (url) => { urls.push(String(url)); return null; };
    return urls;
  });
  for (const digit of "456789") {
    await page.keyboard.press("ControlOrMeta+Alt+Shift+Digit" + digit);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  expect(await open.jsonValue()).toEqual([]);
  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("row", { name: /操作を探す/ })).toBeVisible();
  await expect(dialog.locator("kbd").filter({ hasText: /^(⇧⌥⌘|Ctrl\+Alt\+Shift\+)[4-9]$/ })).toHaveCount(0);
});

test("左サイドパネルの追加ボタンにキーだけが出て、定数のキーで設定画面が開く", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const key = isMac ? "⇧⌥⌘K" : "Ctrl+Alt+Shift+K";
  await expect(page.getByRole("button", { name: "新しいテーブル" })).toHaveAttribute("title", isMac ? "⌥⌘T" : "Ctrl+Alt+T");
  const add = page.getByRole("button", { name: "新しい定数" });
  await add.hover();
  await expect(add).toHaveAttribute("title", key);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyK");
  await expect(page.locator(".constant-item")).toHaveCount(1);
  const name = page.getByTestId("constant-panel").locator("[data-field=name]");
  await expect(name).toHaveValue("定数1");
  await expect(name).toBeFocused();
  await (await ribbonButton(page, "ショートカットキー")).click();
  await expect(page.getByRole("dialog", { name: "ショートカットキー" }).getByRole("row", { name: /新しい定数/ })).toContainText(key);
});

test("ショートカットで行と列を追加できる", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyA");
  await expect(rowsOf(page)).toHaveText("6行 × 4列");
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyL");
  await expect(rowsOf(page)).toHaveText("6行 × 5列");
});

test("Ctrl+Shift+＋ は選んだ行の上に1行だけ挿入し、元の行は下に移る", async ({ page }) => {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const { y } = await cellCenter(page, 1, 0);
  await page.mouse.click(box.x + 20, y);
  await page.keyboard.press("Control+Shift+Equal");
  await expect(rowsOf(page)).toHaveText("6行 × 4列");
  await expect.poll(() => cellText(page, 1, 1)).toBe("");
  expect(await cellText(page, 0, 1)).toBe("東京");
  expect(await cellText(page, 2, 1)).toBe("大阪");
  await page.keyboard.press("Control+Shift+Equal");
  await expect(rowsOf(page)).toHaveText("7行 × 4列");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => cellText(page, 3, 1)).toBe("大阪");
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
});

test("Ctrl+Shift+＋ は選んだ列の左に1列だけ挿入し、元の列は右に移る", async ({ page }) => {
  const rect = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(2)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.top + COLUMN_NUMBER_Y);
  await page.keyboard.press("Control+Shift+Equal");
  await expect(rowsOf(page)).toHaveText("5行 × 5列");
  await expect.poll(() => cellText(page, 1, 2)).toBe("");
  expect(await cellText(page, 1, 1)).toBe("大阪");
  expect(await cellText(page, 1, 3)).toBe("ボールペン 黒");
  await page.keyboard.press("Control+Shift+Equal");
  await expect(rowsOf(page)).toHaveText("5行 × 6列");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => cellText(page, 1, 4)).toBe("ボールペン 黒");
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
});

test("セルでは上に行を挿入し、Ctrl+＝ は従来どおり拡大する", async ({ page }) => {
  await clickCell(page, 1, 1);
  await page.keyboard.press("Control+NumpadAdd");
  await expect(rowsOf(page)).toHaveText("6行 × 4列");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => cellText(page, 2, 1)).toBe("大阪");
  await page.keyboard.press("ControlOrMeta+Equal");
  await expect(page.getByTestId("zoom-value")).toHaveText("110%");
});

for (const [key, name] of [["U", "重複を削除"], ["H", "健康診断"], ["F", "ユーザー定義関数"]] as const) {
  test(`ショートカットで「${name}」を開く`, async ({ page }) => {
    await page.keyboard.press(`ControlOrMeta+Alt+Shift+Key${key}`);
    await expect(page.getByRole("dialog", { name })).toBeVisible();
  });
}

test("ショートカットでマクロの編集画面を開く", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyM");
  await expect(page.getByRole("region", { name: "マクロ" })).toBeVisible();
});

test("左右のパネルを個別に開閉でき、ボタンの説明とヘルプに同じキーが出る", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const leftKey = isMac ? "⌥⌘1" : "Ctrl+Alt+1";
  const rightKey = isMac ? "⌥⌘2" : "Ctrl+Alt+2";
  const left = page.getByTestId("sidebar-toggle");
  const right = page.getByTestId("panel-expand");
  await expect(left).toHaveAttribute("title", `左サイドパネルを閉じる（${leftKey}）`);
  await expect(right).toHaveAttribute("title", `右サイドパネルを開く（${rightKey}）`);

  await page.keyboard.press("ControlOrMeta+Alt+Digit1");
  await expect(left).toHaveAttribute("title", `左サイドパネルを開く（${leftKey}）`);
  await expect(right).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await expect(page.getByTestId("panel-collapse")).toHaveAttribute("title", `右サイドパネルを閉じる（${rightKey}）`);
  await expect(left).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ControlOrMeta+Alt+Digit1");
  await expect(left).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("panel-collapse")).toBeVisible();

  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog", { name: "ショートカットキー" });
  await expect(dialog.getByRole("row", { name: /左サイドパネルを開く・閉じる/ })).toContainText(leftKey);
  await expect(dialog.getByRole("row", { name: /右サイドパネルを開く・閉じる/ })).toContainText(rightKey);
});

test("直接保存できないときはショートカット一覧にもダウンロードの形式とキーを表示する", async ({ page }) => {
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const download = await ribbonButton(page, "ダウンロード");
  await expect(download).toHaveAttribute("title", isMac ? /⌥⌘S \/ ⇧⌘S/ : /Ctrl\+Alt\+S \/ Ctrl\+Shift\+S/);
  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog", { name: "ショートカットキー" });
  await expect(dialog.getByRole("row", { name: /^名前を付けて保存/ })).toHaveCount(0);
  await expect(dialog.getByRole("row", { name: /^Bluut 形式のファイルをダウンロード/ })).toContainText(isMac ? "⌘S" : "Ctrl+S");
  const formats = dialog.getByRole("row", { name: /^ダウンロード/ });
  await expect(formats).toContainText(isMac ? "⌥⌘S" : "Ctrl+Alt+S");
  await expect(formats).toContainText(isMac ? "⇧⌘S" : "Ctrl+Shift+S");
});

test("ヘルプのボタンにフォーカスがあるときは背後の表の編集を取り消さない", async ({ page }) => {
  await page.keyboard.type("2026-12-15");
  await page.keyboard.press("Enter");
  const undo = headerButton(page, "元に戻す");
  await expect(undo).toBeEnabled();
  await (await ribbonButton(page, "ショートカットキー")).click();
  const dialog = page.getByRole("dialog", { name: "ショートカットキー" });
  await dialog.getByRole("button", { name: "閉じる" }).focus();
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(headerButton(page, "元に戻す")).toBeEnabled();
  await expect(headerButton(page, "やり直す")).toBeDisabled();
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

  // 上の「操作を探す」ボタンからも開ける。テーブル一覧にフォーカスがなくても名前の変更を選べる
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

test("⌥⌘E で列の設定を開き、Esc を押しても表を操作できる", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+KeyE");
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "列名" })).toHaveCount(0);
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
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellText(0, 1))).toBe("確定する値");
});

test("先頭行から↑で列名へ移り、F2で編集してEnterで確定、Escで取り消せる", async ({ page }) => {
  const editor = page.getByTestId("cell-editor");
  const name = page.getByRole("textbox", { name: "列名の変更" });
  await clickCell(page, 0, 1);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("columnheader", { name: "支店" })).toBeFocused();
  await page.keyboard.press("F2");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("支店");
  await name.fill("店舗");
  await name.press("Enter");
  await expect(editor).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const renamed = page.getByRole("columnheader", { name: "店舗" });
  await expect(renamed).toBeFocused();
  await page.keyboard.press("F2");
  await expect(name).toHaveValue("店舗");
  await name.fill("仮名");
  await name.press("Escape");
  await expect(editor).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(renamed).toBeFocused();
  expect(await cellText(page, 0, 1)).toBe("東京");
});

test("列名を左右に移動し、↓で戻った先頭セルのShift+↑とF2はセル操作のまま", async ({ page }) => {
  const editor = page.getByTestId("cell-editor");
  await clickCell(page, 0, 0);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("columnheader", { name: "商品" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("columnheader", { name: "支店" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Shift+ArrowUp");
  await expect(editor).toBeFocused();
  expect(await selection(page)).toMatchObject({ anchor: { row: 0, col: 1 }, focus: { row: 0, col: 1 } });
  await page.keyboard.press("F2");
  await expect(editor).toHaveValue("東京");
});

test("列名で上端・左端から移動しても表の値を編集せず、Escで先頭セルへ戻れる", async ({ page }) => {
  await clickCell(page, 0, 0);
  const original = await cellText(page, 0, 0);
  for (const key of ["ArrowUp", "ArrowUp", "ArrowLeft", "Delete"]) await page.keyboard.press(key);
  await expect(page.getByRole("columnheader", { name: "日付" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  expect(await cellText(page, 0, 0)).toBe(original);
});

test("列名で直接入力すると先頭の文字から置き換え、Escで元の名前を保つ", async ({ page }) => {
  await clickCell(page, 0, 1);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("Store1");
  const name = page.getByRole("textbox", { name: "列名の変更" });
  await expect(name).toHaveValue("Store1");
  await name.press("Escape");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("columnheader", { name: "支店" })).toBeFocused();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "てんぽ", selectionStart: 3, selectionEnd: 3 });
  await expect(page.getByRole("columnheader", { name: "支店" })).toHaveValue("てんぽ");
  await cdp.send("Input.insertText", { text: "店舗" });
  await expect(name).toHaveValue("店舗");
  await name.press("Enter");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("columnheader", { name: "店舗" })).toBeFocused();
  expect(await cellText(page, 0, 1)).toBe("東京");
});

test("設定はキーボードで切り替えられ、Esc で閉じても変更が残る", async ({ page }) => {
  const settings = page.getByRole("banner").getByRole("button", { name: "設定", exact: true });
  await settings.press("Enter");
  const dialog = page.getByRole("dialog", { name: "設定", exact: true });
  const tabs = dialog.getByRole("tablist");
  await expect(tabs).toHaveAttribute("aria-orientation", "vertical");
  await expect(tabs.getByRole("tab")).toHaveText(["自動判定", "自動復旧", "保存", "健康診断"]);
  const active = tabs.getByRole("tab", { selected: true });
  await expect(active).toBeFocused();
  await expect(dialog.getByRole("checkbox")).toHaveCount(3);
  for (const [key, name] of [["ArrowDown", "自動復旧"], ["ArrowDown", "保存"], ["ArrowUp", "自動復旧"], ["ArrowUp", "自動判定"], ["ArrowUp", "健康診断"], ["Home", "自動判定"]] as const) {
    await page.keyboard.press(key);
    await expect(active).toHaveText(name);
    await expect(active).toBeFocused();
    await expect(dialog.getByRole("tabpanel")).toHaveAccessibleName(name);
  }
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("checkbox", { name: "ファイルを開くときに選択肢を判定" })).toBeFocused();
  await page.keyboard.press("Tab");
  const paste = dialog.getByRole("checkbox", { name: "貼り付け時に選択肢を判定" });
  await expect(paste).toBeFocused();
  await page.keyboard.press("Space");
  await expect(paste).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  await settings.press("Enter");
  await expect(paste).toBeChecked();
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("狭い画面でも設定の各項目を操作できる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.getByRole("button", { name: "リボンを隠す" }).click();
  const gear = page.getByRole("banner").getByRole("button", { name: "設定", exact: true });
  await expect(gear).toHaveAttribute("title", "設定");
  await expect(gear).toHaveText("");
  await expect(gear).toBeInViewport({ ratio: 1 });
  const locale = await page.getByTestId("locale-button").boundingBox();
  expect((await gear.boundingBox())!.x).toBeGreaterThanOrEqual(locale!.x + locale!.width);
  await gear.click();
  const dialog = page.getByRole("dialog", { name: "設定", exact: true });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const bounds = await dialog.boundingBox();
  for (const name of ["自動判定", "自動復旧", "保存", "健康診断"]) {
    await dialog.getByRole("tab", { name }).click();
    await expect(dialog.getByRole("tabpanel")).toHaveAccessibleName(name);
    expect(await dialog.boundingBox()).toEqual(bounds);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await dialog.getByRole("checkbox", { name: "空のセル" }).check();
  expect(await dialog.evaluate(el => [...el.querySelectorAll("*")].every(node => node.scrollWidth <= node.clientWidth + 1 || !node.clientWidth))).toBe(true);
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(page.getByRole("button", { name: "リボンを表示" })).toHaveAttribute("aria-expanded", "false");
});
