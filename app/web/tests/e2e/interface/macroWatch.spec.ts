import { expect, test } from "../fixtures";
import { openApp } from "../helpers";
import { macroEditor } from "./macroEditor";

test("停止中の式を登録・編集・削除し、配列の中の変更も追跡できる", async ({ page }) => {
  await openApp(page);
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await source.fill(`function main(book: Book): void {
  const items: [{price: number}] = [{price: 1000}];
  items[0].price += 20;
  console.log(items[0].price);
}`);
  // 未反映のまま停止位置と値を変えても、F5 は両方の変更を使う。
  await editor.getByTestId("breakpoint-3").click();
  await source.fill((await source.inputValue()).replace("price: 1000", "price: 100"));
  await source.press("F5");
  const locals = editor.getByTestId("macro-watch");
  await locals.getByRole("button", { name: "items" }).click();
  await locals.getByRole("button", { name: "0" }).click();
  await expect(locals.getByRole("definition").filter({ hasText: /^100$/ })).toBeVisible();
  const watch = editor.getByTestId("watch-list");
  await editor.getByRole("button", { name: "ウォッチに追加" }).click();
  const field = editor.getByRole("textbox", { name: "変数名または式" });
  await field.fill("items[0].price * 2");
  await field.press("Enter");
  await expect(watch.getByRole("definition").filter({ hasText: /^200$/ })).toBeVisible();
  await page.keyboard.press("F10");
  await expect(watch.locator("[data-changed]")).toHaveText("240");
  await expect(locals.getByRole("definition").filter({ hasText: /^120$/ })).toHaveAttribute("data-changed", "true");
  await watch.getByRole("button", { name: /式を編集/ }).click();
  await field.fill("items.length");
  await field.press("Enter");
  await expect(watch.getByRole("definition").filter({ hasText: /^1$/ })).toBeVisible();
  await watch.getByRole("button", { name: /ウォッチから削除/ }).click();
  await expect(watch.getByRole("term")).toHaveCount(0);
  await page.keyboard.press("F5");
  await expect(editor.getByTestId("macro-console")).toContainText("120");
});

test("コードの右クリックから選択した式を追加できる", async ({ page }) => {
  await openApp(page);
  const editor = await macroEditor(page);
  const source = editor.getByTestId("script-source");
  await source.fill("function main(book: Book): void {\n  const price = 2 + 3;\n}");
  await source.evaluate((el: HTMLTextAreaElement) => {
    const i = el.value.indexOf("2 + 3");
    el.setSelectionRange(i, i + 5);
  });
  await source.click({ button: "right", position: { x: 166, y: 42 } });
  await editor.locator(".watch-context").click();
  await expect(editor.getByTestId("watch-list").getByRole("term")).toHaveText("2 + 3");
});
