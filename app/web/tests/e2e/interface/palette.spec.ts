import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, headerButton, selection, waitForGridDrawn } from "../helpers";

const colors = ["Original", "Midnight", "Cobalt", "Glacier", "Iris", "Apricot", "Forest", "Porcelain", "Monochrome"];
const palette = (page: Page) => page.getByRole("button", { name: "カラーテーマ" });
const option = (page: Page, name: string) => page.getByRole("menuitemradio", { name, exact: true });

// 選択列の見出し。列番号・健康診断の印や罫線がない左上を読み、表も描き直されたかを確認する。
function headerColor(page: Page) {
  return page.evaluate(() => {
    const grid = window.__bluut!.grid!;
    const canvas = grid.canvas;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const x = grid.cellBox(0, 0)!.x + 5;
    return canvas.getContext("2d")!.getImageData(x * scale, 5 * scale, 1, 1).data.join(",");
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`全配色を切り替えるとヘッダー・アイコン・表に反映し、ブックの変更にはならない（${colorScheme}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openApp(page);
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-palette", "original");
    const bars = new Set<string>();
    const headers = new Set<string>();
    const icons = new Set<string>();
    for (const name of colors) {
      await palette(page).click();
      await expect(page.getByRole("menuitemradio")).toHaveCount(colors.length);
      await option(page, name).click();
      await expect(root).toHaveAttribute("data-palette", name.toLowerCase());
      await expect(root).toHaveAttribute("data-theme", colorScheme);
      const surface = colorScheme === "dark" ? "80,87,98" : name === "Monochrome" ? "241,241,241" : "239,241,244";
      await expect(root).toHaveCSS("background-color", "rgb(" + surface.replaceAll(",", ", ") + ")");
      const background = colorScheme === "dark" ? surface : name === "Monochrome" ? "235,235,235" : "232,235,239";
      await expect.poll(() => page.evaluate(() => {
        const grid = window.__bluut!.grid!;
        const canvas = grid.canvas;
        const scale = canvas.width / canvas.getBoundingClientRect().width;
        const pixel = (x: number, y: number) => canvas.getContext("2d")!.getImageData(x * scale, y * scale, 1, 1).data.join(",");
        const { x, y, width, height } = grid.cellBox(1, 1)!;
        return [pixel(x + 6, y + 6), pixel(x + width + 6, y + 6), pixel(x + 6, y + height + 6)];
      })).toEqual(Array(3).fill(background + ",255"));
      await expect.poll(async () => headers.has(await headerColor(page))).toBe(false);
      const header = await headerColor(page);
      if (name === "Monochrome") expect(new Set(header.split(",").slice(0, 3)).size).toBe(1);
      headers.add(header);
      bars.add(await page.locator(".topbar").evaluate(el => getComputedStyle(el).backgroundColor));
      const icon = page.locator(".app-title svg, .app-title img");
      // 角から透けるヘッダーの色だけで違いが出ないようにする。
      icons.add((await icon.screenshot({ style: ".topbar { background: white !important; }" })).toString("base64"));
    }
    expect(bars.size).toBe(colors.length);
    expect(icons.size).toBe(colors.length);
    await expect(page.getByTestId("save-status")).toBeEmpty();
    await expect(headerButton(page, "元に戻す")).toBeDisabled();
  });
}

test("キーボードで選んだ配色を明暗と別に記憶し、Esc では変更しない", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openApp(page);
  await palette(page).press("Enter");
  await expect(option(page, "Original")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(option(page, "Midnight")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.getByRole("switch", { name: "テーマ" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-palette", "midnight");
  await page.reload();
  await waitForGridDrawn(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await palette(page).click();
  await expect(option(page, "Midnight")).toHaveAttribute("aria-checked", "true");
  await expect(option(page, "Midnight")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-palette", "midnight");
  expect(await page.evaluate(() => localStorage.getItem("bluut.palette"))).toBe("midnight");
});

test("配色を変えても未保存の編集・選択範囲を保ち、元に戻すと編集だけを取り消す", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("数量.csv", "朝,昼,夜\n1,2,3\n4,5,6\n"));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 1);
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("42");
  await clickCell(page, 1, 1);
  await page.keyboard.press("Shift+ArrowRight");
  const range = await selection(page);
  await palette(page).click();
  await option(page, "Forest").click();
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  expect(await selection(page)).toEqual(range);
  expect(await cellText(page, 0, 1)).toBe("42");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 0, 1)).toBe("2");
  await expect(page.locator("html")).toHaveAttribute("data-palette", "forest");
});

test("保存した配色が不明なときは英語表示でも Original に戻り、別の色を選び直せる", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bluut.palette", "unknown"));
  await page.goto("/?debug&lang=en");
  await waitForGridDrawn(page);
  await expect(page.locator("html")).toHaveAttribute("data-palette", "original");
  await page.getByRole("button", { name: "Color theme" }).click();
  await expect(option(page, "Original")).toHaveAttribute("aria-checked", "true");
  await option(page, "Iris").click();
  await expect(page.locator("html")).toHaveAttribute("data-palette", "iris");
});
