import { expect, test } from "../fixtures";
import { columnText, csv, headerButton, importCsv, openApp, openColumnMenu, waitForGridDrawn } from "../helpers";

test("列の分割は例を確認してから実行し、元の値と先頭ゼロを残してまとめて取り消せる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("商品.csv", "商品,数量\n東::001,1\n西::002,2\n未定,3\n"));
  await waitForGridDrawn(page);
  const open = async () => {
    const menu = await openColumnMenu(page, 0);
    await menu.getByRole("menuitem", { name: "列を分割…" }).click();
  };
  await open();
  const dialog = page.getByRole("dialog", { name: "列を分割" });
  const split = dialog.getByRole("button", { name: "分割する" });
  await expect(dialog.getByRole("alert")).toHaveText("区切り文字が見つかりません。");
  await expect(split).toBeDisabled();
  await page.keyboard.press("Escape");
  const size = page.getByTestId("table-size");
  await expect(size).toHaveText("3行 × 2列");
  await open();
  await dialog.getByRole("combobox").selectOption({ label: "その他" });
  await dialog.getByRole("textbox").fill("::");
  await expect(dialog.getByRole("cell")).toHaveText(["東", "001", "西", "002", "未定", ""]);
  await expect(size).toHaveText("3行 × 2列");
  await split.click();
  await expect(dialog).toBeHidden();
  await expect(size).toHaveText("3行 × 4列");
  await expect.poll(() => columnText(page, 2, 3)).toEqual(["001", "002", ""]);
  expect(await columnText(page, 0, 3)).toEqual(["東::001", "西::002", "未定"]);
  await headerButton(page, "元に戻す").click();
  await expect(size).toHaveText("3行 × 2列");
  await headerButton(page, "やり直す").click();
  await expect(size).toHaveText("3行 × 4列");
  await expect.poll(() => columnText(page, 2, 3)).toEqual(["001", "002", ""]);
});
