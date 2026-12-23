import { readFileSync } from "node:fs";
import { expect, test, type Page } from "../fixtures";
import { cellText, csv, downloadAs, dropFile, importCsv, openApp, ribbonButton, type SavedFile } from "../helpers";

const list = (page: Page) => page.getByRole("navigation", { name: "テーブル" });
const tables = (page: Page) => list(page).getByRole("button");

async function importFiles(page: Page, files: SavedFile[]) {
  const button = await ribbonButton(page, "取り込み");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.click()]);
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles(files);
}

test("CSV と TSV を選択中の表の直後に追加し、取り込みをまとめて取り消し・やり直せる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", "支店,金額\n東京,1200\n"));
  await importFiles(page, [csv("担当.csv", "氏名\n田中\n")]);
  await expect(tables(page)).toHaveText(["売上", "担当"]);
  await tables(page).first().click();
  await importFiles(page, [csv("売上.csv", "支店,金額\n大阪,400\n"), csv("商品.tsv", "番号\t品名\n3\t鉛筆\n")]);
  const order = ["売上", "売上 (2)", "商品", "担当"];
  await expect(tables(page)).toHaveText(order);
  await expect(page.getByTestId("book-name")).toHaveText("売上");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(tables(page)).toHaveText(["売上", "担当"]);
  await (await ribbonButton(page, "やり直す")).click();
  await expect(tables(page)).toHaveText(order);
  await tables(page).nth(2).click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("鉛筆");
  await tables(page).nth(1).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("大阪");
  await tables(page).first().click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("東京");
});

test("後続の Excel が壊れていても先頭ファイルだけを追加せず、編集中の値と履歴を残す", async ({ page }) => {
  await openApp(page);
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("42");
  await importFiles(page, [csv("商品.csv", "品名\n鉛筆\n"), csv("不正.xlsx", "not excel")]);
  await expect(page.getByTestId("error")).toContainText("不正.xlsx");
  await expect(tables(page)).toHaveText(["テーブル1"]);
  await expect.poll(() => cellText(page, 0, 0)).toBe("42");
  await (await ribbonButton(page, "元に戻す")).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("");
});

test("テーブル一覧に Excel をドロップすると、今のブックを残してシート名で追加する", async ({ page }, testInfo) => {
  await openApp(page);
  await importCsv(page, csv("商品.csv", "品名,単価\n鉛筆,80\n"));
  const download = await downloadAs(page, "Excel");
  const path = testInfo.outputPath("マスタ.xlsx");
  await download.saveAs(path);
  await importCsv(page, csv("売上.csv", "支店,金額\n東京,1200\n"));
  await dropFile(page, {
    name: "マスタ.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: readFileSync(path),
  }, list(page));
  await expect(tables(page)).toHaveText(["売上", "商品"]);
  await expect(page.getByTestId("book-name")).toHaveText("売上");
  await tables(page).last().click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("鉛筆");
});

test("長文を含む一括取り込みは確認を断ると全件中止し、再選択して承認すると取り込む", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("元.csv", "番号\n1\n"));
  const files = [csv("短文.txt", "値\nabc\n"), csv("長文.csv", "値\n" + "あ".repeat(100001))];
  const dialog = page.getByRole("dialog", { name: "取り込み" });
  await importFiles(page, files);
  await expect(dialog).toContainText("長文.csv");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(tables(page)).toHaveText(["元"]);
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved");
  await importFiles(page, files);
  await dialog.getByRole("button", { name: "切り詰めて開く" }).click();
  await expect(tables(page)).toHaveText(["元", "短文", "長文"]);
  await expect(page.getByTestId("notice")).toContainText("長文.csv");
  await tables(page).last().click();
  await expect.poll(async () => (await cellText(page, 0, 0))?.length).toBe(100000);
});

test("一括取り込みはファイルごとに文字コードを選べる", async ({ page }) => {
  await openApp(page);
  await importFiles(page, [
    { ...csv("a.csv", ""), buffer: Buffer.from("n\nMálaga", "latin1") },
    { ...csv("b.csv", ""), buffer: Buffer.from([110, 10, 240, 64]) },
  ]);
  const dialog = page.getByRole("dialog", { name: "文字コードを選ぶ" });
  await expect(dialog).toContainText("a.csv");
  await dialog.getByRole("combobox").selectOption("windows-1252");
  await dialog.getByRole("button", { name: "開き直す" }).click();
  await expect(dialog).toContainText("b.csv");
  await expect(dialog.getByRole("combobox")).toHaveValue("shift_jis");
  await dialog.getByRole("button", { name: "開き直す" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("Málaga");
  await tables(page).last().click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("\ue000");
});
