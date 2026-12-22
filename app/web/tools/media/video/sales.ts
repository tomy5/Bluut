import { expect, type Page } from "@playwright/test";
import { activeTable, cellText, clickTypeIcon, clickCell, ribbonButton, saveBook, waitForGridDrawn } from "../../../tests/e2e/helpers";
import { openProducts } from "./products";

const orders = [
  "注文番号,商品コード,数量,店舗,備考",
  "10001,0001,4,東京,",
  "10002,0002,2,東京,ギフト",
  "10002,0002,2,東京,ギフト",
  '10003,0003,1,大阪," 午前指定"',
].join("\n");

export async function sales(page: Page, shot: (start: number, action: () => Promise<void>) => Promise<void>) {
  // 撮影用のブラウザでは、初期設定で隠れている重複と空欄の点も表示する。
  await page.addInitScript(() => localStorage.setItem("bluut.healthDots", JSON.stringify({ duplicate: true, empty: true })));
  await openProducts(page);
  const wait = (ms: number) => page.waitForTimeout(ms);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const ribbon = async (name: string) => {
    const item = await ribbonButton(page, name);
    await item.hover();
    await wait(650);
    await item.click();
  };
  const closePanel = async () => {
    if (await button("右パネルを閉じる").isVisible()) await button("右パネルを閉じる").click();
  };
  const head = async (col: number) => {
    const rect = await page.evaluate((c) => window.__bluut!.grid!.headerScreenRect(c)!, col);
    return { x: (rect.left + rect.right) / 2, y: rect.bottom - 14 };
  };
  const menu = async (col: number, name: string) => {
    const { x, y } = await head(col);
    await page.mouse.click(x, y, { button: "right" });
    const item = page.getByRole("menuitem", { name });
    await item.hover();
    await wait(name === "右に列を挿入" ? 490 : 840);
    await item.click();
  };
  const size = page.getByTestId("table-size");
  await closePanel();
  await waitForGridDrawn(page);
  await page.evaluate((s) => navigator.clipboard.writeText(s), orders);
  await shot(100, async () => {
    await button("新しいテーブル").click();
    await expect(activeTable(page)).toHaveText("テーブル1");
    await wait(560);
    await activeTable(page).dblclick();
    const name = page.getByRole("textbox", { name: "テーブル名の変更" });
    await name.fill("売上");
    await wait(450);
    await name.press("Enter");
    await wait(460);
    await clickCell(page, 0, 0);
    await page.keyboard.press("ControlOrMeta+v");
    await expect(size).toHaveText("5行 × 5列");
    await wait(1850);
    await ribbon("1行目を見出しにする");
    await expect(size).toHaveText("4行 × 5列");
    await clickCell(page, 0, 2);
  });
  await shot(109, async () => {
    await page.keyboard.type("4個", { delay: 150 });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();
    await wait(1250);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await menu(1, "入力規則…");
    await page.getByRole("textbox", { name: "正規表現" }).pressSequentially("[0-9]{4}", { delay: 90 });
    await wait(1050);
    await button("適用").click();
  });
  await shot(118, async () => {
    const remarks = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(4)!);
    // 備考には重複・空欄・不可視文字の3点が並ぶ。
    const x = (remarks.left + remarks.right) / 2 + 16;
    const y = remarks.top + 7;
    await expect.poll(async () => {
      await page.mouse.move(x, y);
      return page.getByRole("grid").getAttribute("title");
    }).toContain("文字の前後に");
    await wait(650);
    await page.mouse.click(x, y);
    const checks = page.getByTestId("data-check-menu");
    await checks.getByRole("button", { name: "「備考」の不可視文字の 1 行を見る" }).hover();
    await wait(1350);
    await page.keyboard.press("Escape");
    await expect(checks).toBeHidden();
    const order = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(0)!);
    await page.mouse.move((order.left + order.right) / 2, order.top + 7, { steps: 24 });
    await expect(page.getByRole("grid")).toHaveAttribute("title", "重複する値があります");
    await wait(680);
    await page.mouse.click((order.left + order.right) / 2, order.top + 7);
    const count = checks.getByRole("button", { name: "「注文番号」の重複する値の 2 行を見る" });
    await count.hover();
    await wait(1280);
    await count.click();
    await expect(size).toContainText("2 / 4");
  });
  await shot(128, async () => {
    await clickCell(page, 1, 0);
    await wait(550);
    await wait(850);
    await page.getByTestId("filter-clear-all").click();
    await wait(620);
    await ribbon("重複を削除");
    await expect(page.getByTestId("duplicate-count")).toContainText("1 行を削除");
    await wait(2150);
    await page.getByTestId("duplicate-dialog-apply").click();
    await expect(size).toHaveText("3行 × 5列");
  });
  await shot(138, async () => {
    const from = await head(3), to = await head(0);
    await page.mouse.move(from.x, from.y);
    await page.evaluate(() => window.__bluut!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 2, col: 3 } }));
    await wait(680);
    await page.mouse.down();
    await page.mouse.move(to.x - 25, to.y, { steps: 28 });
    await page.mouse.up();
    await expect.poll(() => cellText(page, 0, 0)).toBe("東京");
    await wait(480);
    await menu(0, "グループ化");
    await wait(620);
    await clickCell(page, 1, 0);
  });
  const table = (name: string) => page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: new RegExp(name) });
  await shot(145, async () => {
    await clickCell(page, 1, 2);
    await wait(2550);
    await table("商品マスタ").click();
    await waitForGridDrawn(page);
    await clickCell(page, 1, 0);
    await wait(1850);
    await table("売上").click();
    await waitForGridDrawn(page);
    await clickCell(page, 1, 2);
  });
  const add = async (col: number, name: string, expression: string, result: string) => {
    await menu(col - 1, "右に列を挿入");
    await closePanel();
    await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 0));
    await wait(240);
    await waitForGridDrawn(page);
    const target = await head(col);
    await page.mouse.click(target.x, target.y);
    await wait(240);
    const pos = await head(col);
    await page.mouse.dblclick(pos.x, pos.y);
    const title = page.getByRole("textbox", { name: "列名の変更", exact: true });
    await title.selectText();
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await expect(title).toBeHidden();
    await wait(220);
    const types = await clickTypeIcon(page, col);
    const formula = types.getByRole("radio", { name: "数式", exact: true });
    await formula.hover();
    await wait(520);
    await formula.click();
    const editor = page.getByRole("textbox", { name: "数式", exact: true });
    await editor.fill(expression);
    await wait(1050);
    await editor.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await cellText(page, 1, col))?.replaceAll(",", "")).toBe(result);
    await closePanel();
    await waitForGridDrawn(page);
    await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 0));
    await wait(440);
  };
  await shot(155, async () => {
    for (const [col, name, result] of [[4, "商品名", "ボールペン"], [5, "単価", "150"]] as const) {
      await add(col, name, "LOOKUP([商品コード], 商品マスタ[商品コード], 商品マスタ[" + name + "])", result);
    }
  });
  await shot(165, async () => {
    await add(6, "金額", "[単価] * [数量]", "300");
    await clickCell(page, 2, 6);
  });
  await shot(174, async () => {
    for (const col of [4, 5, 3, 6]) {
      await clickCell(page, 1, col);
      await wait(550);
    }
  });
  await shot(180, async () => {
    await button("新しい定数").click();
    const field = (name: string) => page.getByTestId("constant-panel").locator('[data-field="' + name + '"]');
    await field("name").fill("税率");
    await wait(460);
    await field("name").press("Enter");
    await wait(380);
    await field("percent").click();
    await expect(field("percent")).toBeChecked();
    await wait(400);
    await field("value").fill("10");
    await field("value").press("Enter");
    await wait(1050);
    await button("戻る").click();
    await closePanel();
    await waitForGridDrawn(page);
    await add(7, "税込金額", "[金額] * (1 + {税率})", "330");
    await page.getByTestId("sidebar-toggle").click();
    await waitForGridDrawn(page);
  });
  await shot(190, async () => {
    const rect = await page.evaluate(() => window.__bluut!.grid!.summaryScreenRect(7)!);
    await page.mouse.click((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
    const sum = page.getByRole("menuitemradio", { name: "合計" }).first();
    await sum.hover();
    await wait(650);
    await sum.click();
    const total = () => page.evaluate(() => window.__bluut!.grid!.summaryCell(7)?.text.replaceAll(",", ""));
    await expect.poll(total).toBe("2200");
    await wait(1150);
    await clickCell(page, 0, 0);
    const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
    const icon = await page.evaluate(() => window.__bluut!.grid!.headerButtonBox(0, "filter")!);
    await page.mouse.click(box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
    await wait(550);
    await page.getByTestId("filter-popover").getByRole("checkbox", { name: /大阪/ }).click();
    await wait(820);
    await page.getByTestId("filter-apply").click();
    await expect.poll(total).toBe("1650");
    await page.mouse.move(rect.left + 25, rect.top - 16, { steps: 20 });
  });
  await shot(230, async () => {
    await ribbon("履歴に残す");
    const memo = page.getByRole("textbox", { name: "メモ" });
    await wait(700);
    await memo.pressSequentially("売上確認済み", { delay: 120 });
    await wait(1550);
    await memo.press("Enter");
    await expect(memo).toBeHidden();
    await wait(580);
    await saveBook(page, "売上");
  });
  await shot(240, async () => {
    await ribbon("履歴");
    await wait(1500);
    await button("履歴 1 を別のブックとして保存").hover();
    await wait(1650);
  });
  await page.keyboard.press("Escape");
  await shot(249, async () => {
    await (await ribbonButton(page, "ダウンロード")).hover();
    for (const format of ["CSV", "Excel"]) {
      await page.getByRole("menuitem", { name: new RegExp("^" + format + " 形式") }).hover();
      await wait(1230);
    }
  });
}
