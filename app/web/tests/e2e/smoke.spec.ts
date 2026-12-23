import { expect, test } from "./fixtures";
import { activeTable, ribbonButton } from "./helpers";

test("空の表（1行1列）が開き、計算エンジンが起動する", async ({ page }) => {

  await page.goto("/");

  const title = page.getByRole("heading", { name: "Bluut" });
  await expect(title).toBeVisible();
  const icon = title.locator("img");
  await expect(icon).toBeVisible();
  await expect(icon).toHaveAttribute("src", /\/icon\.svg$/);
  await expect.poll(() => icon.evaluate((img) => img instanceof HTMLImageElement ? img.naturalWidth : 0)).toBeGreaterThan(0);
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // タブの名前は、名前のない新しいブックでは「Bluut」だけ（名前が付くと「ブックの名前 - Bluut」）
  await expect(page).toHaveTitle("Bluut");
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await expect(page.getByRole("button", { name: "新しいテーブル" })).toBeEnabled();
  await expect((await ribbonButton(page, "開く"))).toBeEnabled();
});

test("タブとホーム画面のアイコンを読み込める", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="icon"]').getAttribute("href");
  // 置く場所のパスによらず動くよう、相対パス
  expect(href).toBe("./icon.svg");
  const icon = await request.get(href!);
  expect(icon.ok()).toBe(true);
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
  const touch = await request.get((await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"))!);
  expect(touch.ok()).toBe(true);
});

test("リボンはタブ（ファイル／操作／表示／開発／ヘルプ）に分かれ、ボタンはまとまりごとに並ぶ", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  const tabs = page.getByRole("tablist", { name: "リボンのタブ" }).getByRole("tab");
  await expect(tabs).toHaveText(["ファイル", "操作", "表示", "開発", "ヘルプ"]);
  // 初めは操作
  await expect(page.getByRole("tab", { name: "操作" })).toHaveAttribute("aria-selected", "true");

  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  const layout: Record<string, Record<string, string[]>> = {
    // Chrome では手元のファイルに保存でき、形式は「名前を付けて保存」で選ぶので、ダウンロードは出ない
    ファイル: { ブック: ["新規", "開く", "取り込み", "自動判定", "自動復旧"], 保存: ["保存", "名前を付けて保存"], 履歴: ["履歴に残す", "履歴", "履歴なしで保存"], サンプル: ["サンプルを開く"] },
    操作: {
      編集: ["元に戻す", "やり直す"],
      検索: ["検索"],
      行: ["重複を削除", "1行目を見出しにする"],
      絞り込み: ["詳細フィルター", "保存した条件"],
      集計: ["集計表を作成"],
    },
    表示: {
      表示形式: ["桁区切り", "パーセント"],
      列: ["幅を合わせる", "列を固定", "すべての列をグループ化"],
      縞模様: ["行の縞", "列の縞"],
      セル: ["行と列の強調", "健康診断"],
      向き: ["行と列を入れ替え"],
    },
    開発: { コード: ["ユーザー定義関数", "マクロ"] },
    ヘルプ: { ヘルプ: ["Bluut について", "関数一覧", "ショートカットキー", "操作を探す", "GitHub", "不具合を報告", "バージョン"] },
  };
  const gridTop = async () => (await page.getByRole("grid", { name: "表" }).boundingBox())!.y;
  const top = await gridTop();
  for (const [tab, groups] of Object.entries(layout)) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    // まとまりの並びも確かめる
    expect(await ribbon.getByRole("group").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(Object.keys(groups));
    for (const [group, buttons] of Object.entries(groups)) {
      await expect(ribbon.getByRole("group", { name: group }).locator("button")).toHaveText(buttons);
    }
    // タブを切り替えても、下の表は動かない
    expect(await gridTop()).toBe(top);
  }

  // タブは ←→ でも移れる（右端の次は左端）
  await page.getByRole("tab", { name: "ヘルプ" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "ファイル" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "ファイル" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "ヘルプ" })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("tab", { name: "表示", exact: true }).click();
  await expect(ribbon.getByRole("button", { name: "列の設定" })).toHaveCount(0);
});

test("ヘルプの読むだけの窓は、外を押しても閉じる。中を押しても閉じない", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  for (const name of ["Bluut について", "関数一覧", "ショートカットキー", "バージョン"]) {
    await ribbon.getByRole("button", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog).toBeVisible();
    // 中（見出し）を押しても閉じない
    await dialog.getByRole("heading", { name }).click();
    await expect(dialog).toBeVisible();
    // 外（左上の隅）を押すと閉じる
    await page.mouse.click(5, 5);
    await expect(dialog).toBeHidden();
  }
});

test("ヘルプのタブから、このアプリの趣旨とショートカットキーの一覧を開ける", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  // 「バージョン」を押すと、バージョンの番号・ビルドした日とコミット・付け方・変更の履歴へのリンクが見える
  await ribbon.getByRole("button", { name: "バージョン", exact: true }).click();
  const version = page.getByRole("dialog", { name: "バージョン" });
  await expect(version.getByTestId("app-version")).toContainText(/^(\d+\.\d+\.\d+)(\1 のあとの変更を含むビルドです)?\d{4}-\d{2}-\d{2} にビルド(・コミット [0-9a-f]{7,})?変更の履歴$/);
  await expect(version.getByRole("link", { name: "変更の履歴" })).toHaveAttribute("href", "https://github.com/tomy5/bluut/blob/main/docs/CHANGELOG.md");
  await version.getByRole("button", { name: "閉じる" }).click();
  await expect(version).toBeHidden();

  await ribbon.getByRole("button", { name: "Bluut について" }).click();
  const about = page.getByRole("dialog", { name: "Bluut について" });
  await expect(about).toContainText("列ごとにデータ型を指定できるスプレッドシートです");
  await expect(about).toContainText("Apache License 2.0");
  await expect(about).toContainText(/Bluut \d+\.\d+\.\d+/);
  await expect(about.getByRole("link", { name: "ハンドブック" })).toHaveAttribute("href", /docs\/$/);
  // 使っているライブラリのライセンスの一覧を開ける
  const href = await about.getByRole("link", { name: "ライブラリのライセンス" }).getAttribute("href");
  const licenses = await page.request.get(href!);
  expect(licenses.ok()).toBe(true);
  const body = await licenses.text();
  for (const name of ["react 19", "react-dom 19", "scheduler"]) expect(body).toContain(name);
  // 閉じるボタンにフォーカスがあり、Enter・Esc で閉じる
  const closeAbout = about.getByRole("button", { name: "閉じる" });
  await expect(closeAbout).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(about.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(closeAbout).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();

  await ribbon.getByRole("button", { name: "ショートカットキー" }).click();
  const keys = page.getByRole("dialog", { name: "ショートカットキー" });
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  await expect(keys.getByRole("row", { name: /^保存/ })).toContainText(isMac ? "⌘S" : "Ctrl+S");
  await expect(keys.getByRole("row", { name: /^名前を付けて保存/ })).toContainText(isMac ? "⇧⌘S" : "Ctrl+Shift+S");
  await keys.getByRole("button", { name: "閉じる" }).click();
  await expect(keys).toBeHidden();

  // 「操作を探す」からも開ける
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("趣旨");
  await page.keyboard.press("Enter");
  await expect(about).toBeVisible();
});
