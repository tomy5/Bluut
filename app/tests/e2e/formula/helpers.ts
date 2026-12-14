import { type Page } from "../fixtures";
import { csv, importCsv, openApp, waitForGridDrawn } from "../helpers";

export const grid = (page: Page) => page.getByRole("grid", { name: "表" });
export const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
export const formulaInput = (page: Page) => panel(page).getByRole("textbox", { name: "数式" });
export const editor = (page: Page) => page.getByTestId("cell-editor");

export async function openSales(page: Page, options: { blankPrice?: boolean } = {}) {
  const data = "商品,単価,数量\nりんご,100,3\nみかん,200,0\n";
  await openApp(page);
  await importCsv(page, csv("売上.csv", options.blankPrice ? data + "ぶどう,,2\n" : data));
  await waitForGridDrawn(page);
}

// 列幅が変わっても、セルの左側を押す。右端の操作ボタンを避けるため。
export async function cellPoint(page: Page, row: number, col: number, offset = 12) {
  const box = await grid(page).boundingBox();
  const cell = await page.evaluate(({ row, col }) => window.__frogel!.grid!.cellBox(row, col), { row, col });
  if (!box || !cell) throw new Error(`セルが表示されていません。行 ${row + 1}、列 ${col + 1}`);
  return { x: box.x + cell.x + offset, y: box.y + cell.y + cell.height / 2 };
}
