import { expect, type Locator, type Page } from "@playwright/test";
import { cellText, chooseColumnType, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../../../tests/e2e/helpers";
import { macroEditor } from "../../../tests/e2e/interface/macroEditor";

const points = `function POINTS(amount: number): number {
  // 税抜き100円ごとに1ポイント
  return Math.floor(amount / 100);
}`;

const monthly = `function main(book: Book): void {
  const sales = book.table("売上");
  const amounts = sales.column("金額").values();
  let total = 0;
  for (const amount of amounts) {
    if (typeof amount === "number") total += amount;
  }
  console.log("注文数", amounts.length);
  console.log("今月の売上", total);
}`;

export async function advanced(page: Page, shot: (start: number, action: () => Promise<void>) => Promise<void>) {
  const click = async (target: Locator) => {
    await target.hover();
    await page.waitForTimeout(360);
    await target.click();
  };
  await openApp(page);
  await importCsv(page, csv("売上.csv", "商品名,金額,ポイント\nノート,1200,\nボールペン,300,\nファイル,500,\n"));
  await waitForGridDrawn(page);
  const functions = page.getByRole("dialog", { name: "ユーザー定義関数", exact: true });
  await (await ribbonButton(page, "ユーザー定義関数")).click();
  await functions.getByTestId("script-source").fill(points);
  await functions.getByRole("button", { name: "ブックに反映" }).click();
  await expect(functions.getByRole("status")).toContainText("ブックに反映しました");
  const close = functions.getByRole("button", { name: "閉じる" });
  await close.click();
  await chooseColumnType(page, 2, "数式");
  const formula = page.getByRole("textbox", { name: "数式" });
  await formula.fill("POINTS([金額])");
  await expect(page.getByTestId("formula-type")).toHaveText("結果の型：数値");
  await formula.press("ControlOrMeta+Enter");
  for (const [row, value] of ["12", "3", "5"].entries()) {
    await expect.poll(() => cellText(page, row, 2)).toBe(value);
  }
  await clickCell(page, 0, 2);
  const button = await ribbonButton(page, "ユーザー定義関数");
  await shot(255, async () => {
    await click(button);
    await expect(functions.getByTestId("script-source")).toHaveValue(points);
    await page.waitForTimeout(2450);
    await click(close);
    await clickCell(page, 1, 2);
    await page.waitForTimeout(720);
  });

  await page.getByTestId("panel-collapse").click();
  const editor = await macroEditor(page);
  await editor.getByTestId("macro-name").fill("月次集計");
  await editor.getByTestId("script-source").fill(monthly);
  const line = editor.getByTestId("breakpoint-9");
  await shot(261, async () => {
    await page.waitForTimeout(700);
    await click(line);
    await page.waitForTimeout(600);
    await click(editor.getByRole("button", { name: "実行", exact: true }));
    await page.waitForTimeout(1100);
    await click(editor.getByRole("button", { name: "実行する" }));
    await expect(line).toHaveAttribute("aria-current", "step");
    const watch = editor.getByTestId("macro-watch");
    const total = watch.getByRole("definition").filter({ hasText: /^2000$/ });
    await expect(total).toBeVisible();
    await page.waitForTimeout(800);
    await total.hover();
    await page.waitForTimeout(1950);
  });
}
