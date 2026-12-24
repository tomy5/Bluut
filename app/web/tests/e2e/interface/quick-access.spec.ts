import { expect, test, type Page } from "../fixtures";
import { openApp, historyItem, ribbonButton } from "../helpers";

// クイックアクセスツールバー（リボンの下のアイコンだけのボタン）と、リボンを隠す仕組み
const bar = (page: Page) => page.getByRole("toolbar", { name: "クイックアクセスツールバー" });
const names = (page: Page) => bar(page).getByRole("button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
const menu = (page: Page) => page.getByRole("menu", { name: "クイックアクセスツールバーのメニュー" });
const panel = (page: Page) => page.locator("#ribbon-panel");

test("初めは保存・元に戻す・やり直す。押すとリボンと同じ操作をし、使えないときは押せない", async ({ page }) => {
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

test("リボンのボタンを右クリックして足す・外す。押せないボタンでも足せる。開き直しても覚えている", async ({ page }) => {
  await openApp(page);
  await (await ribbonButton(page, "検索")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す", "検索"]);

  // 押せないボタンも足せる。値のない列では押せない「桁区切り」を足す
  const clear = await ribbonButton(page, "桁区切り");
  await expect(clear).toBeDisabled();
  await clear.click({ button: "right", force: true });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す", "検索", "桁区切り"]);

  // すでにあるボタンをリボンで右クリックすると、外すメニューになる
  await (await ribbonButton(page, "元に戻す")).click({ button: "right", force: true });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーから削除" }).click();
  expect(await names(page)).toEqual(["保存", "やり直す", "検索", "桁区切り"]);

  await openApp(page);
  expect(await names(page)).toEqual(["保存", "やり直す", "検索", "桁区切り"]);
});

test("重複を削除・履歴の3操作も、開き直して同じ順に使える", async ({ page }) => {
  await openApp(page);
  const added = ["重複を削除", "履歴に残す", "履歴", "履歴なしで保存"];
  for (const name of added) {
    const item = name === "重複を削除" ? await ribbonButton(page, name) : await historyItem(page, name === "履歴" ? "履歴を表示" : name);
    await item.click({ button: "right", force: true });
    await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  }
  const expected = ["保存", "元に戻す", "やり直す", ...added];
  expect(await names(page)).toEqual(expected);
  await openApp(page);
  expect(await names(page)).toEqual(expected);
});

test("ツールバーのボタンを右クリックして、左右へ移す・外す（端では移せない）。Shift+F10 でもメニューが出る", async ({ page }) => {
  await openApp(page);
  // 初めは保存も押せないが、右クリックのメニューは出る
  await bar(page).getByRole("button", { name: "保存" }).click({ button: "right", force: true });
  await expect(menu(page).getByRole("menuitem", { name: "左へ移動" })).toBeDisabled();
  await menu(page).getByRole("menuitem", { name: "右へ移動" }).click();
  expect(await names(page)).toEqual(["元に戻す", "保存", "やり直す"]);

  await (await ribbonButton(page, "検索")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  await bar(page).getByRole("button", { name: "検索" }).focus();
  await page.keyboard.press("Shift+F10");
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーから削除" }).click();
  await bar(page).getByRole("button", { name: "保存" }).click({ button: "right", force: true });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーから削除" }).click();
  expect(await names(page)).toEqual(["元に戻す", "やり直す"]);

  // 押せない「やり直す」も右クリックで動かせる
  await bar(page).getByRole("button", { name: "やり直す" }).click({ button: "right", force: true });
  await expect(menu(page).getByRole("menuitem", { name: "右へ移動" })).toBeDisabled();
  await menu(page).getByRole("menuitem", { name: "左へ移動" }).click();
  expect(await names(page)).toEqual(["やり直す", "元に戻す"]);
});

test("ドラッグで並べ替える", async ({ page }) => {
  await openApp(page);
  await (await ribbonButton(page, "検索")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  const from = (await bar(page).getByRole("button", { name: "検索" }).boundingBox())!;
  const to = (await bar(page).getByRole("button", { name: "保存" }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await names(page)).toEqual(["検索", "保存", "元に戻す", "やり直す"]);
});

test("以前に追加した健康診断だけをツールバーから除く", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bluut.quickAccess", JSON.stringify(["find", "dataCheck", "save"]));
  });
  await openApp(page);
  expect(await names(page)).toEqual(["検索", "保存"]);
});

test("12個までしか入らない。超えて足そうとすると理由を出す", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "bluut.quickAccess",
      JSON.stringify(["save", "undo", "redo", "copy", "cut", "paste", "find", "zoomIn", "zoomOut", "zoomReset", "addRowsAbove", "addRows"]),
    );
  });
  await openApp(page);
  await expect(bar(page).getByRole("button")).toHaveCount(12);
  await (await ribbonButton(page, "行の縞")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  await expect(page.getByTestId("error")).toContainText("クイックアクセスツールバーに入れられるのは12個までです");
  await expect(bar(page).getByRole("button")).toHaveCount(12);
});

test("リボンを隠すと、タブの行とツールバーだけになる。開き直しても隠したまま", async ({ page }) => {
  await openApp(page);
  await expect(panel(page)).toBeVisible();
  await page.getByRole("button", { name: "リボンを隠す" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(bar(page)).toBeVisible();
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
  expect(await names(page)).toEqual(["保存"]);
  expect(await page.evaluate(() =>
    ["colorScheme", "locale", "quickAccess", "ribbonCollapsed", "sidebarCollapsed"].map(k => localStorage.getItem("bluut." + k))
  )).toEqual(["dark", "ja", '["save"]', "true", "false"]);
});
