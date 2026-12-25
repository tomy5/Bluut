import { expect, test, type Page } from "../fixtures";
import { cellText, chooseFileToOpen, csv, HEADER_HEIGHT, importCsv, openApp, ROW_HEIGHT, selection, waitForGridDrawn } from "../helpers";

// 左サイドパネル（テーブルと定数の一覧）の開閉。閉じると表が広がり、フッターにテーブルの名前を出す。
// 開閉の状態はブラウザに覚え、ブックには入れない
const HEAD = Array.from({ length: 12 }, (_, i) => `列${i + 1}`).join(",");
const ROW = (n: number) => Array.from({ length: 12 }, (_, i) => `${n}-${i + 1}`).join(",");
const DATA = `${HEAD}\n${ROW(1)}\n${ROW(2)}\n${ROW(3)}\n`;

const sidebar = (page: Page) => page.getByRole("complementary", { name: "テーブルの一覧" });
const toggle = (page: Page) => page.getByTestId("sidebar-toggle");
const width = async (page: Page, name: "grid" | "sidebar") =>
  Math.round((await (name === "grid" ? page.getByRole("grid", { name: "表" }) : sidebar(page)).boundingBox())!.width);

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("横長.csv", DATA));
  await waitForGridDrawn(page);
});

test("ボタンで閉じると表が広がり、フッターにテーブルの名前が出る。もう一度押すと元の幅に戻る", async ({ page }) => {
  const sidebarOpen = await width(page, "sidebar");
  const gridOpen = await width(page, "grid");
  expect(sidebarOpen).toBe(240);
  await expect(page.getByTestId("statusbar-table")).toHaveCount(0);

  await expect(toggle(page)).toHaveAccessibleName("左サイドパネルを閉じる");
  await toggle(page).click();
  await expect.poll(() => width(page, "sidebar")).toBeLessThanOrEqual(24);
  await expect.poll(() => width(page, "grid")).toBeGreaterThanOrEqual(gridOpen + 200);
  await expect(page.getByTestId("statusbar-table")).toHaveText("テーブル：横長");
  await expect(toggle(page)).toHaveAccessibleName("左サイドパネルを開く");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  // 一覧は見えない
  await expect(sidebar(page).getByRole("button", { name: /横長/ })).toBeHidden();

  await toggle(page).click();
  await expect.poll(() => width(page, "sidebar")).toBe(240);
  await expect.poll(() => width(page, "grid")).toBe(gridOpen);
  await expect(page.getByTestId("statusbar-table")).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: /横長/ })).toBeVisible();
});

test("選んだセルは開閉で変わらず、閉じたあとに押したセルがそのまま選ばれる。入力中の値も残る", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  const box = (await grid.boundingBox())!;
  // 横にスクロールしていない状態で、1列目の1行目を選んで閉じる
  await page.mouse.click(box.x + 48 + 10, box.y + HEADER_HEIGHT + ROW_HEIGHT / 2);
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 0 });
  await toggle(page).click();
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 0 });

  // 表が左へ動いたあと、1列目の2行目を押すと、そのセルが選ばれる
  const moved = (await grid.boundingBox())!;
  expect(moved.x).toBeLessThan(box.x - 200);
  await page.mouse.click(moved.x + 48 + 10, moved.y + HEADER_HEIGHT + ROW_HEIGHT + ROW_HEIGHT / 2);
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 0 });

  // 10列目まで右へ移ってから開いても、10列目が選ばれたまま
  for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowRight");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 9 });
  await toggle(page).click();
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 9 });

  // 入力の途中でボタンを押すと、ほかのボタンと同じく先に確定する。打った文字は消えない
  await page.keyboard.type("途中");
  await toggle(page).click();
  await expect.poll(() => cellText(page, 1, 9)).toBe("途中");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 9 });
});

test("閉じたまま読み込み直すと閉じた状態で始まり、保存の状態は変わらない", async ({ page }) => {
  const status = page.getByTestId("save-status");
  const before = await status.getAttribute("data-status");
  await toggle(page).click();
  await expect(status).toHaveAttribute("data-status", before ?? "");
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect.poll(() => width(page, "sidebar")).toBeLessThanOrEqual(24);
  await expect(toggle(page)).toHaveAccessibleName("左サイドパネルを開く");
  await toggle(page).click();
  await expect.poll(() => width(page, "sidebar")).toBe(240);
});

test("閉じたままでも、ファイルを開け、「操作を探す」と矢印から開閉できる", async ({ page }) => {
  await toggle(page).click();
  await chooseFileToOpen(page, csv("二つ目.csv", "名前\nりんご\n"));
  await expect(page.getByTestId("statusbar-table")).toHaveText("テーブル：二つ目");

  await page.keyboard.press("ControlOrMeta+KeyK");
  const palette = page.getByRole("dialog", { name: "操作を探す" });
  await page.keyboard.type("左サイドパネル");
  await palette.getByRole("option", { name: /左サイドパネルを開く/ }).click();
  await expect.poll(() => width(page, "sidebar")).toBe(240);

  await toggle(page).click();
  await expect.poll(() => width(page, "sidebar")).toBeLessThanOrEqual(24);
});

test("左サイドパネルの右端をドラッグし、矢印キーでも幅を調整できる", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 720 });
  const handle = page.getByRole("separator", { name: "左サイドパネルの幅" });
  const drag = async (dx: number) => {
    const rect = (await handle.boundingBox())!;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 5 });
    await page.mouse.up();
  };
  const gridWidth = await width(page, "grid");
  const before = await selection(page);
  await expect(handle).toHaveAttribute("aria-valuenow", "240");
  await drag(100);
  await expect.poll(() => width(page, "sidebar")).toBe(340);
  await expect.poll(() => width(page, "grid")).toBe(gridWidth - 100);
  await handle.press("ArrowLeft");
  await expect(handle).toHaveAttribute("aria-valuenow", "324");
  await handle.press("ArrowRight");
  await toggle(page).click();
  await expect(handle).toBeHidden();
  await toggle(page).click();
  await expect.poll(() => width(page, "sidebar")).toBe(340);
  await drag(-300);
  await expect.poll(() => width(page, "sidebar")).toBe(160);
  await drag(600);
  await expect.poll(() => width(page, "sidebar")).toBe(480);
  await page.getByTestId("panel-expand").click();
  await page.setViewportSize({ width: 800, height: 720 });
  await expect.poll(() => width(page, "sidebar")).toBe(320);
  expect(await width(page, "grid")).toBeGreaterThan(0);
  expect(await selection(page)).toEqual(before);
  await page.reload();
  await expect(handle).toHaveAttribute("aria-valuenow", "240");
});
