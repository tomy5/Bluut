import { expect, test, type Page } from "../fixtures";
import { nameBookIfAsked, openApp, ribbonButton } from "../helpers";

const bar = (page: Page) => page.locator(".topbar .book-actions");
const names = (page: Page) => bar(page).getByRole("button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
const panel = (page: Page) => page.locator("#ribbon-panel");

test("ヘッダーに保存・元に戻す・やり直すを常設し、使えないときは理由を示す", async ({ page }) => {
  await openApp(page);
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す"]);
  const undo = bar(page).getByRole("button", { name: "元に戻す" });
  await expect(undo).toBeDisabled();
  // 押せないときもキーだけを表示し、理由は読み上げ用の説明に残す
  const save = bar(page).getByRole("button", { name: "保存" });
  await expect(save).toHaveAttribute("title", /^(⌘S|Ctrl\+S)$/);
  await expect(save).toHaveAttribute("aria-description", "保存できません");
  await save.click({ force: true });
  await expect(page.locator("header").getByRole("alert")).toHaveText("保存できません");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(undo).toHaveAttribute("title", /^(⌘Z|Ctrl\+Z)$/);
  await expect(undo).toHaveAttribute("aria-description", "元に戻す操作はありません");

  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("cell-editor")).toHaveClass(/idle/);
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  await expect(undo).toBeEnabled();
  await expect(undo).toHaveAccessibleName(/^元に戻す：[^：]+$/);
  await expect(save).toBeEnabled();
  await expect(undo).toHaveAttribute("title", /^(⌘Z|Ctrl\+Z)$/);
  await undo.click();
  await expect(bar(page).getByRole("button", { name: "やり直す" })).toBeEnabled();
});

test("従来の登録内容にかかわらずヘッダーに3操作を表示し、狭い画面でも使える", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bluut.quickAccess", '["find"]'));
  await openApp(page);
  await expect(page.locator(".quick-access")).toHaveCount(0);
  await (await ribbonButton(page, "検索")).click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Escape");
  for (const width of [960, 540, 390, 320]) {
    await page.setViewportSize({ width, height: 600 });
    expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す"]);
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "設定", exact: true })).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => localStorage.getItem("bluut.quickAccess"))).toBe('["find"]');
});

test("リボンを隠してもヘッダーの操作は使える。開き直しても隠したまま", async ({ page }) => {
  await openApp(page);
  await expect(panel(page)).toBeVisible();
  await page.getByRole("button", { name: "リボンを隠す" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(bar(page)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 650 });
  const top = async () => (await page.getByRole("grid", { name: "表" }).boundingBox())!.y;
  const before = await top();
  await page.getByTestId("cell-editor").focus();
  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await expect(bar(page).getByRole("button", { name: "元に戻す" })).toBeEnabled();
  expect(await top()).toBe(before);
  await bar(page).getByRole("button", { name: "元に戻す" }).click();
  await expect(bar(page).getByRole("button", { name: "やり直す" })).toBeEnabled();
  await bar(page).getByRole("button", { name: "やり直す" }).click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  const downloading = page.waitForEvent("download");
  await bar(page).getByRole("button", { name: "保存" }).click();
  expect((await nameBookIfAsked(page, downloading, "試験")).suggestedFilename()).toBe("試験.bluut");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved");
  expect(await top()).toBe(before);
  await expect(page.getByRole("button", { name: "リボンを表示" })).toHaveAttribute("aria-expanded", "false");

  await openApp(page);
  await expect(panel(page)).toBeHidden();
  await page.getByRole("button", { name: "リボンを表示" }).click();
  await expect(panel(page)).toBeVisible();
});

test("隠しているときにタブを押すと重ねて出し、ボタンを押す・外を押す・Esc で隠れる。表は動かない", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "リボンを隠す" }).click();
  const grid = page.getByRole("grid", { name: "表" });
  const before = (await grid.boundingBox())!;

  await page.getByRole("tab", { name: "表示" }).click();
  await expect(panel(page)).toBeVisible();
  expect((await grid.boundingBox())!.y).toBe(before.y);
  await page.getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name: "行と列の強調", exact: true }).click();
  await expect(panel(page)).toBeHidden();
  await expect(await ribbonButton(page, "行と列の強調")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  await page.getByRole("tab", { name: "操作" }).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();

  await page.getByRole("tab", { name: "操作" }).click();
  await expect(panel(page)).toBeVisible();
  await page.getByRole("grid", { name: "表" }).click({ position: { x: 200, y: 180 } });
  await expect(panel(page)).toBeHidden();
});

test("⌘F1（Windows は Ctrl+F1）で、隠す・表示するを切り替える。タブのダブルクリックでは隠れない", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "操作" }).dblclick();
  await expect(panel(page)).toBeVisible();

  await page.keyboard.press("ControlOrMeta+F1");
  await expect(panel(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+F1");
  await expect(panel(page)).toBeVisible();
});

test("旧名の設定を引き継ぎ、保存済みの新しい設定を優先する", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("frogel.colorScheme", "dark");
    localStorage.setItem("frogel.locale", "ja");
    localStorage.setItem("frogel.quickAccess", '["save"]');
    localStorage.setItem("frogel.ribbonCollapsed", "true");
    localStorage.setItem("frogel.sidebarCollapsed", "true");
    localStorage.setItem("bluut.sidebarCollapsed", "false");
  });
  await openApp(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(panel(page)).toBeHidden();
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す"]);
  expect(await page.evaluate(() =>
    ["colorScheme", "locale", "quickAccess", "ribbonCollapsed", "sidebarCollapsed"].map(k => localStorage.getItem("bluut." + k))
  )).toEqual(["dark", "ja", null, "true", "false"]);
});
