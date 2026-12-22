import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { chooseFileToOpen, openApp, waitForGridDrawn } from "../../../tests/e2e/helpers";

const dir = "test-results/intro-sales";
const path = dir + "/売上明細.csv";
const totalColumn = 8;

// 注文番号は重複させない。撮影後の検証用に、対象月の行数と合計をCSV作成時にも求める。
function createSales() {
  mkdirSync(dir, { recursive: true });
  const file = openSync(path, "w");
  let rows = 0;
  let sum = 0;
  const dates = Array.from({ length: 1080 }, (_, d) => new Date(Date.UTC(2024, 0, 1 + d)).toISOString().slice(0, 10));
  let chunk = "注文日,注文番号,店舗,商品コード,商品名,単価,数量,金額,税込金額\n";
  let seed = 192;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(n * seed / 2 ** 32);
  };
  try {
    for (let i = 0; i < 1_000_000; i++) {
      const day = dates[Math.floor(i * dates.length / 1_000_000)]!;
      const store = random(2) ? "東京" : "大阪";
      const p = random(3);
      const name = ["ノート", "ボールペン", "ファイル"][p]!;
      const price = [300, 150, 500][p]!;
      // まとめ買いの注文を少数含め、降順で先頭の金額が変化する様子を見せる。
      const quantity = i % 2111 === 0 ? random(100) + 20 : random(10) + 1;
      const amount = quantity * price;
      const total = amount * 11 / 10;
      chunk += `${day},A${1000000 + i},${store},000${p + 1},${name},${price},${quantity},${amount},${total}\n`;
      if (day.startsWith("2026-02")) {
        rows++;
        sum += total;
      }
      if (i % 10_000 === 9999) {
        writeFileSync(file, chunk);
        chunk = "";
      }
    }
  } finally {
    closeSync(file);
  }
  return { rows, sum };
}

export async function million(page: Page, shot: (start: number, action: () => Promise<void>) => Promise<void>) {
  const { rows, sum } = createSales();
  await openApp(page);
  const size = page.getByTestId("table-size");
  const pause = (ms: number) => page.waitForTimeout(ms);
  const menu = page.getByTestId("filter-popover");
  const grid = page.getByRole("grid", { name: "表" });
  const openFilter = async (col: number) => {
    const rect = (await grid.boundingBox())!;
    const header = (await page.evaluate((c) => window.__bluut!.grid!.headerScreenRect(c), col))!;
    await page.mouse.move((header.left + header.right) / 2, header.bottom - 14, { steps: 16 });
    const box = (await page.evaluate((c) => window.__bluut!.grid!.headerButtonBox(c, "filter"), col))!;
    await page.mouse.click(rect.x + box.x + box.width / 2, rect.y + box.y + box.height / 2);
    await expect(menu).toBeVisible();
  };

  await shot(200, async () => {
    await chooseFileToOpen(page, path);
    await expect(size).toHaveText("1,000,000行 × 9列", { timeout: 25_000 });
    await waitForGridDrawn(page);
    await pause(750);
    await page.mouse.move(22, 705, { steps: 18 });
  });
  await shot(207, async () => {
    await grid.hover();
    for (let i = 0; i < 36; i++) await page.mouse.wheel(0, 42);
    await pause(300);
    await openFilter(totalColumn);
    const sort = menu.getByRole("button", { name: "降順で並べ替え" });
    await sort.hover();
    await pause(1140);
    await sort.click();
    await expect(page.getByTestId("notice")).toHaveText("「税込金額」で降順に並べ替えました");
  });
  await shot(212, async () => {
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("ControlOrMeta+f");
    const input = page.getByTestId("find-input");
    await expect(input).toBeFocused();
    await pause(1150);
    await input.pressSequentially("A1835174", { delay: 105 });
    await expect(page.getByTestId("find-count")).toHaveText("1 / 1件");
    await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.selection.anchor.col)).toBe(1);
    await pause(2850);
    await input.press("Escape");
  });
  await page.keyboard.press("ControlOrMeta+Home");
  await pause(300);
  await shot(219, async () => {
    await openFilter(0);
    await pause(1150);
    await menu.getByRole("checkbox", { name: "すべて選ぶ" }).uncheck();
    await pause(1050);
    await menu.getByRole("button", { name: "2026年", exact: true }).click();
    await pause(1420);
    await menu.getByRole("checkbox", { name: "2月", exact: true }).check();
    await pause(1150);
    await page.getByTestId("filter-apply").click();
    await expect(size).toContainText(`${rows.toLocaleString("ja-JP")} / 1,000,000行を表示`);
    await pause(1200);
    const rect = (await page.evaluate((col) => window.__bluut!.grid!.summaryScreenRect(col), totalColumn))!;
    await page.mouse.move((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2, { steps: 15 });
    await page.mouse.down();
    await page.mouse.up();
    const item = page.getByRole("menu", { name: "集計のメニュー" }).getByRole("menuitemradio", { name: "合計" }).first();
    await item.hover();
    await pause(1150);
    await item.click();
    await page.mouse.move(rect.left + 5, rect.top + 10, { steps: 18 });
    await expect.poll(() => page.evaluate((col) => window.__bluut!.grid!.summaryCell(col)?.text.replaceAll(",", ""), totalColumn)).toBe(String(sum));
  });
}
