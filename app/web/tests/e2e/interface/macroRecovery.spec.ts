import { expect, test } from "../fixtures";
import { cellText, csv, importCsv, openApp } from "../helpers";
import { macroEditor } from "./macroEditor";

test("マクロの下書きだけを編集して閉じても、名前と未完成のコードを復旧し、反映せず破棄できる", async ({ page, context }) => {
  await page.clock.install();
  await openApp(page);
  await importCsv(page, csv("在庫.csv", "数量\n42\n"));
  const editor = await macroEditor(page);
  const initialName = await editor.getByTestId("macro-name").inputValue();
  const initialCode = await editor.getByTestId("script-source").inputValue();
  const name = "数量を確認";
  const code = "function main(book: Book) {\n  const stock = ";
  await editor.getByTestId("macro-name").fill(name);
  await editor.getByTestId("script-source").fill(code);
  await expect(editor).toHaveAttribute("data-draft", "true");
  await page.clock.fastForward(10_000);
  // Worker が下書きの記録を終えるまで待ってから、閉じる前の確認を通さずにタブを閉じる。
  await expect.poll(async () => JSON.stringify(await context.storageState({ indexedDB: true }))).toContain("const stock = ");
  await page.close();

  const next = await context.newPage();
  await next.goto("/?debug");
  const dialog = next.getByRole("dialog", { name: "ブックの復旧" });
  await dialog.getByRole("button", { name: "復旧する" }).click();
  const draft = next.getByRole("region", { name: "マクロ", exact: true });
  await expect(draft.getByTestId("macro-name")).toHaveValue(name);
  await expect(draft.getByTestId("script-source")).toHaveValue(code);
  await expect(draft).toHaveAttribute("data-draft", "true");

  await draft.getByRole("button", { name: "元に戻す", exact: true }).click();
  await draft.getByRole("button", { name: "変更を破棄" }).click();
  await expect(draft.getByTestId("macro-name")).toHaveValue(initialName);
  await expect(draft.getByTestId("script-source")).toHaveValue(initialCode);
  await expect.poll(() => cellText(next, 0, 0)).toBe("42");
});
