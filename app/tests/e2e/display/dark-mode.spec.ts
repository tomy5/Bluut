import { expect, test, type Page } from "../fixtures";
import { openApp, ribbonButton, waitForGridDrawn } from "../helpers";

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset["theme"]);
/** 表（Canvas）の右の真ん中あたり（空のところ。下には集計行がある）の色。背景の色が変わったかを見る */
const gridBackground = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas[role=grid]")!;
    const [r, g, b] = canvas.getContext("2d")!.getImageData(canvas.width - 40, Math.round(canvas.height / 2), 1, 1).data;
    return `${r},${g},${b}`;
  });
const pageBackground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("ヘッダーの「テーマ」のスイッチでライトとダークを切り替え、開き直しても覚えている", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openApp(page);
  // 初めは OS の色（いまはライト）
  expect(await theme(page)).toBe("light");
  const title = page.getByRole("heading", { name: "Bluut" });
  const topbar = page.locator(".topbar");
  await expect(title).toHaveCSS("color", "rgb(30, 49, 89)");
  await expect(topbar).toHaveCSS("background-color", "rgb(237, 242, 255)");
  const light = await gridBackground(page);
  expect(light).toBe("255,255,255");

  // ヘッダーの右端（「操作を探す」と言語の一覧のあいだ）。リボンにはない
  const button = page.getByRole("banner").getByRole("switch", { name: "テーマ" });
  await expect(page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole("switch")).toHaveCount(0);
  await expect(button).toHaveAttribute("role", "switch");
  await expect(button).toHaveAttribute("aria-checked", "false");
  // マウスを当てると、名前とショートカットキーを出す（ヘッダーではマークだけで、名前を書いていないので）
  await expect(button).toHaveAttribute("title", /^テーマ（(⇧⌥⌘D|Ctrl\+Alt\+Shift\+D)）$/);

  // 押すとダーク：画面も表も暗くなる
  await button.click();
  await expect(button).toHaveAttribute("aria-checked", "true");
  await expect(title).toHaveCSS("color", "rgb(193, 206, 255)");
  await expect(topbar).toHaveCSS("background-color", "rgb(52, 66, 89)");
  expect(await theme(page)).toBe("dark");
  await expect.poll(() => gridBackground(page)).toBe("50,52,56");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#323438");
  expect(await pageBackground(page)).not.toBe("rgb(255, 255, 255)");

  // 見た目の設定なので、元に戻す記録には残さない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();

  // 開き直してもダークのまま（OS がライトでも）。読み込み中からダーク
  await page.reload();
  expect(await theme(page)).toBe("dark");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  await expect.poll(() => gridBackground(page)).toBe("50,52,56");

  // ショートカットキー（⇧⌥⌘D / Ctrl+Alt+Shift+D）でも切り替えられる
  await page.getByTestId("cell-editor").focus();
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyD");
  await expect.poll(() => theme(page)).toBe("light");
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyD");
  await expect.poll(() => theme(page)).toBe("dark");

  // 操作を探すからも切り替えられる
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("テーマをライトにする");
  await page.keyboard.press("Enter");
  await expect.poll(() => theme(page)).toBe("light");
  await expect.poll(() => gridBackground(page)).toBe(light);
});

test("初めて開いたときだけ OS の色に合わせ、あとは OS が変わっても合わせない", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openApp(page);
  expect(await theme(page)).toBe("dark");
  // 開いているあいだに OS が変わっても、そのまま
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: light)").matches)).toBe(true);
  expect(await theme(page)).toBe("dark");
  // 初めに合わせた色を覚えているので、開き直しても OS（ライト）には合わせない
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  expect(await theme(page)).toBe("dark");
});
