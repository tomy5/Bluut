import { expect, test, type Locator } from "../fixtures";
import { openApp } from "../helpers";

// ボタンの大きさを保つための透明な枠は許容する。フォーカスを示す outline は対象外。
async function expectNoFrame(button: Locator) {
  await expect(button).toBeVisible();
  const visible = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    return ["top", "right", "bottom", "left"].filter((side) => {
      const border = "border-" + side;
      const color = style.getPropertyValue(border + "-color");
      return parseFloat(style.getPropertyValue(border + "-width")) > 0 && !/^rgba\(.*?, 0\)$/.test(color);
    });
  });
  expect(visible, await button.innerText()).toEqual([]);
}

const background = (tab: Locator) => tab.evaluate((element) => getComputedStyle(element).backgroundColor);

for (const colorScheme of ["light", "dark"] as const) {
  test(`選択中のタブは太字と下線で、ホバーとキーボードのフォーカスは異なる背景で示す（${colorScheme}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openApp(page);
    await expect(page.getByRole("switch", { name: "テーマ" })).toHaveAttribute("data-theme-value", colorScheme);

    const active = page.getByRole("tab", { name: "操作", exact: true });
    const next = page.getByRole("tab", { name: "表示", exact: true });
    await expect(active).toHaveAttribute("aria-selected", "true");
    await expectNoFrame(active);
    const selected = await active.evaluate((tab) => {
      const style = getComputedStyle(tab);
      const line = getComputedStyle(tab, "::after");
      return { color: style.color, weight: Number(style.fontWeight), underline: parseFloat(line.borderBottomWidth), lineColor: line.borderBottomColor };
    });
    expect(selected.weight).toBeGreaterThanOrEqual(600);
    expect(selected.underline).toBeGreaterThan(0);
    expect(selected.lineColor).toBe(selected.color);
    await expect(next).not.toHaveCSS("color", selected.color);

    const idle = await background(next);
    await next.hover();
    await expect(next).not.toHaveCSS("background-color", idle);
    const hover = await background(next);
    await page.mouse.move(0, 0);
    await active.press("ArrowRight");
    await expect(next).toBeFocused();
    await expect(next).toHaveAttribute("aria-selected", "true");
    await expect(next).toHaveCSS("color", selected.color);
    await expect(next).not.toHaveCSS("background-color", idle);
    await expect(next).not.toHaveCSS("background-color", hover);
  });

  test(`ヘッダーとフッターのボタンを装飾枠で囲まない（${colorScheme}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openApp(page);
    await expectNoFrame(page.getByRole("banner").getByRole("button", { name: /^操作を探す/ }));
    await expectNoFrame(page.getByTestId("locale-button"));
    await expectNoFrame(page.getByTestId("zoom-value"));
    await expectNoFrame(page.locator("footer").getByRole("button", { name: "拡大", exact: true }));
  });
}

test("「Bluut について」で Tab と Shift+Tab はダイアログ内を循環する", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const about = page.getByRole("button", { name: "Bluut について", exact: true });
  await about.click();
  const dialog = page.getByRole("dialog", { name: "Bluut について" });
  const close = dialog.getByRole("button", { name: "閉じる" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(about).toBeFocused();
});
