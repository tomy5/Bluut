import { expect, test, type Page } from "../fixtures";
import { clickCell, csv, importCsv, openApp, headerButton, ribbonButton, waitForGridDrawn } from "../helpers";

// 文字や罫線に重ならないよう、セル左上の余白で背景色を比較する。
function backgrounds(page: Page) {
  return page.getByRole("grid").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const pixel = (row: number, col: number) => {
      const cell = window.__bluut!.grid!.cellBox(row, col)!;
      const x = Math.floor((cell.x + 4) * canvas.width / rect.width);
      const y = Math.floor((cell.y + 4) * canvas.height / rect.height);
      return canvas.getContext("2d")!.getImageData(x, y, 1, 1).data.join(",");
    };
    return [pixel(0, 0), pixel(1, 0), pixel(0, 1), pixel(1, 1)];
  });
}

// 交点を避け、行の上下と列の左右の罫線を同じ位置で比較する。
function bandEdges(page: Page) {
  return page.getByRole("grid").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const cell = window.__bluut!.grid!.cellBox(1, 1)!;
    const first = window.__bluut!.grid!.cellBox(0, 0)!;
    const pixel = (x: number, y: number) => canvas.getContext("2d")!.getImageData(
      Math.floor(x * canvas.width / rect.width), Math.floor(y * canvas.height / rect.height), 1, 1,
    ).data.join(",");
    return [
      pixel(first.x + 6, cell.y + 0.5), pixel(first.x + 6, cell.y + cell.height + 0.5),
      pixel(cell.x - 0.5, first.y + 6), pixel(cell.x + cell.width - 0.5, first.y + 6),
    ];
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`選択セルの行と列だけに色が付き、範囲選択で消える（${colorScheme}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openApp(page);
    await importCsv(page, csv("数量.csv", "朝,昼,夜\n1,2,3\n4,5,6\n7,8,9\n"));
    await waitForGridDrawn(page);
    if (colorScheme === "dark") await (await ribbonButton(page, "行と列を入れ替え")).click();
    const toggle = await ribbonButton(page, "行と列の強調");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await clickCell(page, 1, 1);
    await expect.poll(async () => {
      const [other, row, col, active] = await backgrounds(page);
      return row === other && col === other && active !== other;
    }).toBe(true);
    const normal = await bandEdges(page);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await clickCell(page, 2, 2);
    await expect.poll(async () => new Set(await backgrounds(page)).size).toBe(1);
    const [plain] = await backgrounds(page);
    await clickCell(page, 1, 1);
    await expect.poll(async () => {
      const [other, row, column, active] = await backgrounds(page);
      return other === plain && row !== plain && column === row && active !== row;
    }).toBe(true);
    const edges = await bandEdges(page);
    expect(edges.every((color, i) => color !== normal[i])).toBe(true);
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => bandEdges(page)).toEqual(normal);
    await expect.poll(async () => (await backgrounds(page)).slice(0, 3)).toEqual([plain, plain, plain]);
  });
}

test("強調の設定はブラウザに残り、ショートカットで解除できる", async ({ page }) => {
  await openApp(page);
  await (await ribbonButton(page, "行と列の強調")).click();
  await expect(headerButton(page, "元に戻す")).toBeDisabled();
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await page.reload();
  const toggle = await ribbonButton(page, "行と列の強調");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ControlOrMeta+Alt+x");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(await ribbonButton(page, "行と列の強調")).toHaveAttribute("aria-pressed", "false");
});

test("固定列をまたいで行が強調され、先頭列の左端にも罫線が見える", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("数量.csv", "朝,昼,夜\n1,2,3\n4,5,6\n7,8,9\n"));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Alt+Digit8");
  await clickCell(page, 1, 0);
  const leftEdge = () => page.getByRole("grid").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const cell = window.__bluut!.grid!.cellBox(0, 0)!;
    const ctx = canvas.getContext("2d")!;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const pixel = (offset: number) => ctx.getImageData((cell.x + offset) * scale, (cell.y + 4) * scale, 1, 1).data.join(",");
    return pixel(0) !== pixel(4);
  });
  await expect.poll(leftEdge).toBe(false);
  await (await ribbonButton(page, "行と列の強調")).click();
  await expect.poll(leftEdge).toBe(true);
  await expect.poll(async () => {
    const [column, active, plain, row] = await backgrounds(page);
    return column === row && plain !== row && active !== row;
  }).toBe(true);
});
