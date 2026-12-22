import { expect, test } from "../fixtures";
import { COLUMN_NAME_Y, cellCenter, cellText, clickCell, csv, iconName, importCsv, openApp, waitForGridDrawn } from "../helpers";

test.beforeEach(async ({ page }) => {
  await openApp(page);
  const rows = ["未着手", "対応中", "完了", "完了", "未着手", "対応中", ""].map((s, i) => `作業${i + 1},${s}`);
  await importCsv(page, csv("進捗.csv", ["作業,状態", ...rows].join("\n")));
  await waitForGridDrawn(page);
});

test("自動配色は再起動後も保持し、次に開いたファイルから反映する", async ({ page }) => {
  const colors = page.getByRole("menuitemcheckbox", { name: "選択肢を自動配色" });
  const settings = async () => {
    await page.getByRole("tab", { name: "ファイル", exact: true }).click();
    await page.getByRole("button", { name: "自動判定", exact: true }).click();
  };
  const openBranch = async (name: string) => {
    await importCsv(page, csv(name, "支店,売上\n東京,1\n大阪,2\n東京,3\n大阪,4\n"));
    await waitForGridDrawn(page);
    const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
    await page.mouse.click((await cellCenter(page, 0, 0)).x, box.y + COLUMN_NAME_Y);
  };
  await settings();
  await colors.click();
  await page.keyboard.press("Escape");
  await openApp(page);
  await settings();
  await expect(colors).not.toBeChecked();
  await expect(page.getByRole("menuitemcheckbox", { name: "ファイルを開くときに選択肢を判定" })).toBeChecked();
  await page.keyboard.press("Escape");
  await openBranch("支店1.csv");
  const tokyo = page.getByRole("button", { name: /^「東京」の色：/ });
  await expect(tokyo).toHaveAccessibleName("「東京」の色：灰");
  await settings();
  await colors.click();
  await page.keyboard.press("Escape");
  await expect(tokyo).toHaveAccessibleName("「東京」の色：灰");
  await openBranch("支店2.csv");
  await expect(tokyo).toHaveAccessibleName("「東京」の色：青");
});

test("ファイルと貼り付けの自動判定は別々に保存し、次の取り込みから反映する", async ({ page }) => {
  const file = page.getByRole("menuitemcheckbox", { name: "ファイルを開くときに選択肢を判定" });
  const paste = page.getByRole("menuitemcheckbox", { name: "貼り付け時に選択肢を判定" });
  const settings = async () => {
    await page.getByRole("tab", { name: "ファイル", exact: true }).click();
    await page.getByRole("button", { name: "自動判定", exact: true }).click();
  };
  await settings();
  await expect(file).toBeChecked();
  await expect(paste).not.toBeChecked();
  await file.click();
  await expect(paste).not.toBeChecked();
  await paste.click();
  await page.keyboard.press("Escape");
  await expect.poll(() => iconName(page, 1)).toBe("選択肢");
  await openApp(page);
  await settings();
  await expect(file).not.toBeChecked();
  await expect(paste).toBeChecked();
  await page.keyboard.press("Escape");
  await importCsv(page, csv("地域.csv", "支店,個数\n東京,1\n大阪,2\n東京,3\n大阪,4\n"));
  await waitForGridDrawn(page);
  await expect.poll(() => iconName(page, 0)).toBe("テキスト");
  await expect.poll(() => iconName(page, 1)).toBe("数値");
  await clickCell(page, 0, 2);
  await page.evaluate(() => window.__bluut!.grid!.pasteText("東京\n大阪\n東京\n大阪"));
  await expect.poll(() => iconName(page, 2)).toBe("選択肢");
  await clickCell(page, 0, 2);
  await page.evaluate(() => window.__bluut!.grid!.pasteText("京都"));
  await expect.poll(() => iconName(page, 2)).toBe("テキスト");
  await expect.poll(() => cellText(page, 0, 2)).toBe("京都");
  await expect.poll(() => cellText(page, 1, 2)).toBe("大阪");
});

test("型アイコンに空欄を除いた判定件数が出て、列の設定で選択肢の自動判定の条件を読める", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  const box = (await grid.boundingBox())!;
  const icon = await page.evaluate(() => window.__bluut!.grid!.typeIconBox(1)!);
  await page.mouse.move(box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
  await expect(grid).toHaveAttribute("title", /選択肢 · 自動判定/);
  await expect(grid).toHaveAttribute("title", /読み込み時に6件中3種類を検出/);

  const { x } = await cellCenter(page, 0, 1);
  await page.mouse.click(x, box.y + COLUMN_NAME_Y);
  const settings = page.getByRole("complementary", { name: "列の設定" });
  await settings.getByRole("button", { name: "選択肢の自動判定について" }).click();
  await expect(page.getByText(/読み込み時に6件中3種類を検出/)).toBeVisible();
  await expect(page.getByText(/4件以上/)).toBeVisible();
  await expect(page.getByText(/20種類以内/)).toBeVisible();
});

test("1,001行目まで含めた判定結果と元の値を表に表示する", async ({ page }) => {
  const rows = Array.from({ length: 1000 }, (_, i) => i % 2 ? "東京,西" : "大阪,東");
  await importCsv(page, csv("全件.csv", ["支店,地域", ...rows, "京都, 北 "].join("\n")));
  await waitForGridDrawn(page);
  const grid = page.getByRole("grid", { name: "表" });
  const box = (await grid.boundingBox())!;
  for (const [col, title] of [/読み込み時に1001件中3種類を検出/, /型：テキスト/].entries()) {
    const icon = await page.evaluate((c) => window.__bluut!.grid!.typeIconBox(c)!, col);
    await page.mouse.move(box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
    await expect(grid).toHaveAttribute("title", title);
  }
  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+End");
  await expect.poll(() => cellText(page, 1000, 1)).toBe(" 北 ");
});

test("選択肢セルの右端を押すと全候補が開き、今の値と異なる候補をクリックして変更できる", async ({ page }) => {
  await clickCell(page, 0, 1);
  await expect(page.getByRole("button", { name: "選択肢", exact: true })).toBeVisible();
  const cell = await page.evaluate(() => window.__bluut!.grid!.cellBox(0, 1)!);
  const { x, y } = await cellCenter(page, 0, 1);
  await page.mouse.click(x + cell.width / 2 - 13, y);
  const list = page.getByRole("listbox", { name: "選択肢" });
  await expect(list.getByRole("option")).toHaveText(["未着手", "対応中", "完了"]);
  await list.getByRole("option", { name: "完了" }).click();
  await expect(list).toBeHidden();
  await expect.poll(() => cellText(page, 0, 1)).toBe("完了");
});

test("右パネルから空欄を設定し、元に戻しても判定時の件数を表示する", async ({ page }) => {
  await clickCell(page, 0, 1);
  await page.getByTestId("panel-expand").click();
  const choices = page.getByTestId("text-panel").getByRole("combobox");
  await expect(choices).toHaveValue("未着手");
  await choices.focus();
  await choices.selectOption({ value: "" });
  await expect.poll(() => cellText(page, 0, 1)).toBe("");
  await expect(choices).toHaveValue("");
  await page.getByRole("button", { name: "選択肢の自動判定について" }).click();
  await expect(page.getByText(/読み込み時に6件中3種類を検出/)).toBeVisible();
  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(choices).toHaveValue("未着手");
});

test("読み取り専用の表ではセルと右パネルから選択肢を変更できない", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /進捗/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await expect(page.getByTestId("read-only")).toBeVisible();
  await clickCell(page, 0, 1);
  await expect(page.getByRole("button", { name: "選択肢", exact: true })).toBeHidden();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.getByRole("listbox", { name: "選択肢" })).toBeHidden();
  // 読み取り専用では ↓ が通常の行移動になるため、最初のセルを選び直す。
  await clickCell(page, 0, 1);
  await page.getByTestId("panel-expand").click();
  await expect(page.getByTestId("text-panel-input")).toHaveValue("未着手");
  await expect(page.getByTestId("text-panel-input")).toHaveAttribute("readonly", "");
});

test("Alt+↓で選択肢を開き、Esc なら値を保ち、開き直して Enter で候補を確定できる", async ({ page }) => {
  await clickCell(page, 1, 1);
  const list = page.getByRole("listbox", { name: "選択肢" });
  await page.keyboard.press("Alt+ArrowDown");
  await expect(list).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  expect(await cellText(page, 1, 1)).toBe("対応中");

  await page.keyboard.press("Alt+ArrowDown");
  await expect(list).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("未着手");
});
