import { expect, test } from "../fixtures";
import { waitForGridDrawn } from "../helpers";

// 表示言語の切り替え（src/shared/i18n）。E2E のブラウザの言語は日本語（playwright.config.ts）

const languageNames = ["日本語", "English", "简体中文", "Français", "Deutsch", "Italiano", "한국어", "Español"];

for (const [lang, html, actions, left, right, view] of [
  ["ja", "ja", "操作", "左サイドパネルを閉じる", "右サイドパネルを閉じる", "表示"],
  ["en", "en", "Actions", "Close left panel", "Close right panel", "View"],
  ["zh", "zh-Hans", "操作", "关闭左侧面板", "关闭右侧面板", "视图"],
  ["fr", "fr", "Actions", "Fermer le panneau gauche", "Fermer le panneau droit", "Affichage"],
  ["de", "de", "Aktionen", "Linken Bereich schließen", "Rechten Bereich schließen", "Ansicht"],
  ["it", "it", "Azioni", "Chiudi pannello sinistro", "Chiudi pannello destro", "Visualizza"],
  ["ko", "ko", "작업", "왼쪽 패널 닫기", "오른쪽 패널 닫기", "보기"],
  ["es", "es", "Acciones", "Cerrar panel izquierdo", "Cerrar panel derecho", "Vista"],
] as const) {
  test(`${lang} のリボンは狭い画面でも操作名とグループ名が重ならず、タブ間で高さが揃う`, async ({ page }) => {
    await page.setViewportSize({ width: 840, height: 700 });
    await page.goto(`/?debug&lang=${lang}`);
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
    const tabs = page.locator(".ribbon-tab");
    const heights = new Set<number>();
    for (const tab of await tabs.all()) {
      if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
      const toolbar = page.locator(".ribbon-toolbar");
      await expect(toolbar).toBeVisible();
      const layout = await toolbar.evaluate((element) => {
        const clipped = [...element.querySelectorAll(".ribbon-label, .ribbon-group-label")].filter(label => {
          const rect = label.getBoundingClientRect();
          const parent = label.parentElement!.getBoundingClientRect();
          return rect.left < parent.left || rect.right > parent.right || rect.bottom > parent.bottom
            || label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight;
        });
        return { height: element.clientHeight, clipped: clipped.map(label => label.textContent) };
      });
      expect(layout.clipped).toEqual([]);
      heights.add(layout.height);
    }
    expect(heights.size).toBe(1);
  });

  test(`${lang} で左右のパネルを閉じる文言が揃い、行と列の縞のキーは言語に依存しない`, async ({ page }) => {
    await page.goto(`/?debug&lang=${lang}`);
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
    await expect(page.locator("html")).toHaveAttribute("lang", html);
    await expect(page.getByRole("tab", { name: actions, exact: true })).toBeVisible();
    await expect(page.getByTestId("sidebar-toggle")).toHaveAccessibleName(left);
    await page.getByTestId("panel-expand").click();
    await expect(page.getByTestId("panel-collapse")).toHaveAccessibleName(right);
    await page.getByRole("tab", { name: view, exact: true }).click();
    const prefix = await page.evaluate(() => /Mac/.test(navigator.platform) ? "⌥⌘" : "Ctrl+Alt+");
    await expect(page.locator('#ribbon-panel [data-command-id="rowStripes"]')).toHaveAttribute("title", prefix + "3");
    await expect(page.locator('#ribbon-panel [data-command-id="columnStripes"]')).toHaveAttribute("title", prefix + "4");
  });
}

test("ブラウザの言語（日本語）で開き、ヘッダーの右側に8つの言語を、それぞれの言語の名前で出す", async ({ page }) => {
  await page.goto("/?debug");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await page.getByTestId("locale-button").click();
  await expect(page.getByRole("menu", { name: "言語" }).getByRole("menuitemradio")).toHaveText(languageNames);
  await expect(page.getByRole("menuitemradio", { name: "日本語" })).toHaveAttribute("aria-checked", "true");
});

test("言語のメニューを開いて何も選ばずに閉じても（外側を押す・Esc・ボタンをもう一度押す）、フォーカスを表に戻す", async ({ page }) => {
  await page.goto("/?debug");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  const button = page.getByTestId("locale-button");
  const menu = page.getByRole("menu", { name: "言語" });

  await button.click();
  await expect(menu).toBeVisible();
  // ヘッダーの何もない所（「操作を探す」のすぐ左）を押す
  const palette = (await page.getByRole("banner").getByRole("button", { name: /操作を探す/ }).boundingBox())!;
  await page.mouse.click(palette.x - 24, palette.y + palette.height / 2);
  await expect(menu).toBeHidden();
  await expect(page.getByTestId("cell-editor")).toBeFocused();

  await button.click();
  await expect(page.getByRole("menuitemradio", { name: "日本語" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "English" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");

  await button.click();
  await button.click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId("cell-editor")).toBeFocused();
});

test.describe("ブラウザの言語が英語なら", () => {
  test.use({ locale: "en-US" });
  test("英語の画面で開く", async ({ page }) => {
    await page.goto("/?debug");
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("tab", { name: "Actions" })).toBeVisible();
  });
});

test.describe("ブラウザの言語がオーストリアのドイツ語なら", () => {
  test.use({ locale: "de-AT" });
  test("ドイツ語で開き、言語を続けて切り替えても既存のテーブル名を保ち、次回は最後に選んだ言語で開く", async ({ page }) => {
    await page.goto("/?debug");
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await expect(page.getByRole("tab", { name: "Aktionen", exact: true })).toBeVisible();
    const sidebar = page.getByRole("complementary").filter({ hasText: "Tabelle1" });
    await expect(sidebar).toBeVisible();
    for (const [name, id, view] of [["Italiano", "it", "Visualizza"], ["한국어", "ko", "보기"], ["Español", "es", "Vista"]] as const) {
      await page.getByTestId("locale-button").click();
      await page.getByRole("menuitemradio", { name, exact: true }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", id);
      await expect(page.getByRole("tab", { name: view, exact: true })).toBeVisible();
      await expect(sidebar).toBeVisible();
    }
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("tab", { name: "Acciones", exact: true })).toBeVisible();
    await expect(page.getByRole("complementary").filter({ hasText: "Tabla1" })).toBeVisible();
  });
});

test("?lang=fr で開くとフランス語。ヘッダーの右側の言語の一覧で日本語に戻すと、覚えて次も日本語で開く", async ({ page }) => {
  await page.goto("/?debug&lang=fr");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.getByRole("tab", { name: "Actions" })).toBeVisible();
  // リボンのタブを開かなくても、ヘッダーにいつも見えている
  const button = page.getByRole("banner").getByRole("button", { name: "Langue : Français" });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole("menu", { name: "Langue" }).getByRole("menuitemradio")).toHaveText(languageNames);

  await page.getByRole("menuitemradio", { name: "日本語" }).click();
  await expect(page.getByRole("tab", { name: "表示" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  expect(await page.evaluate(() => localStorage.getItem("bluut.locale"))).toBe("ja");

  await page.goto("/?debug");
  await expect(page.getByRole("tab", { name: "操作" })).toBeVisible();
});

test("英語の画面では、リボン・操作を探す・表の読み上げの名前も英語。日本語に切り替えると表の名前も戻る", async ({ page }) => {
  await page.goto("/?debug&lang=en");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  await expect(page.getByRole("button", { name: "Find", exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Tables" })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Table" })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+KeyK");
  await expect(page.getByRole("dialog", { name: "Search commands" })).toBeVisible();
  await page.keyboard.type("insert row");
  await expect(page.getByRole("option", { name: /Insert row below/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByTestId("locale-button").click();
  await page.getByRole("menuitemradio", { name: "日本語" }).click();
  await expect(page.getByRole("grid", { name: "表" })).toBeVisible();
  // 選んだあとは言語のメニューを閉じ、表にフォーカスを戻す
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.getByRole("tab", { name: "操作" }).click();
  await expect(page.getByRole("button", { name: "検索", exact: true })).toBeVisible();
});

test("英語の画面では、ヘルプ（関数一覧・Bluut について）も英語。関数の構文も新しいテーブルの名前も英語", async ({ page }) => {
  await page.goto("/?debug&lang=en");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByRole("complementary", { name: "Tables" })).toContainText("Table1");
  await page.getByRole("tab", { name: "Help" }).click();
  await page.getByRole("button", { name: "Function list" }).click();
  const guide = page.getByRole("dialog", { name: "Function list" });
  await expect(guide.getByRole("table").filter({ hasText: "ROUND(number, decimal places)" })).toBeVisible();
  await expect(guide).not.toContainText("[Price] * [Qty]");
  await guide.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "About Bluut" }).click();
  const about = page.getByRole("dialog", { name: "About Bluut" });
  await expect(about.getByRole("link", { name: "introduction page" })).toHaveAttribute("href", /\/about\/en\/$/);
});

test("高さが限られた画面でも言語一覧の最後までキーボードで移動できる", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 240 });
  await page.goto("/?debug");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await page.getByTestId("locale-button").click();
  await page.keyboard.press("End");
  const last = page.getByRole("menuitemradio", { name: "Español" });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});

test("Windows でも日本語・英語の UI は Noto Sans JP、セルは Noto Sans Mono を使う", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "Win32" }));
  await page.goto("/?debug&lang=ja");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByRole("tab", { name: "操作", exact: true })).toHaveCSS("font-family", /^"Noto Sans JP"/);
  await expect(page.getByTestId("cell-editor")).toHaveCSS("font-family", /^"Noto Sans Mono"/);
  await page.goto("/?debug&lang=en");
  await expect(page.getByRole("tab", { name: "Actions", exact: true })).toHaveCSS("font-family", /^"Noto Sans JP"/);
});
