import { expect, test, type Page } from "../fixtures";
import { CHECK_HEIGHT, clickCell, columnText, csv, importCsv, openApp, openFileSettings, headerButton, ribbonButton, waitForGridDrawn } from "../helpers";

// 重複を削除：比べる列を選び、消す行の数を見てから、今の並びで一番上の行を残して消す。元に戻すで戻る
const DATA = "支店,金額\n東京,100\n東京,100\n大阪,300\n東京,100\n大阪,400\n";

const dialog = (page: Page) => page.getByRole("dialog", { name: "重複を削除" });
const size = (page: Page) => page.getByTestId("table-size");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("支店.csv", DATA));
  await waitForGridDrawn(page);
});

test("比べる列を選ぶと消す行の数が出る。削除すると一番上の行を残し、元に戻すで戻る", async ({ page }) => {
  await expect(size(page)).toHaveText("5行 × 2列");
  await (await ribbonButton(page, "重複を削除")).click();
  await expect(dialog(page)).toBeVisible();
  const count = dialog(page).getByTestId("duplicate-count");
  await expect(dialog(page).getByTestId("duplicate-column-count")).toHaveText(["3", "2"]);
  // 初めはすべての列で比べる
  await expect(count).toHaveText("重複している 2 行を削除します。残るのは 3 行です");
  const examples = dialog(page).getByTestId("duplicate-preview").locator("tbody tr");
  await expect(examples).toHaveCount(2);
  await expect(examples.first().locator("th, td")).toHaveText(["1", "2", /東京.*100/]);
  await expect(examples.last().locator("th, td")).toHaveText(["1", "4", /東京.*100/]);
  // 金額を外すと、支店だけで比べる
  await dialog(page).getByRole("checkbox", { name: "金額" }).uncheck();
  await expect(count).toHaveText("重複している 3 行を削除します。残るのは 2 行です");
  await expect(examples).toHaveCount(3);
  await expect(examples.last().locator("th, td")).toHaveText(["3", "5", "大阪"]);
  // すべて外すと、削除できない
  await dialog(page).getByRole("checkbox", { name: "支店" }).uncheck();
  await expect(count).toHaveText("比べる列を選んでください");
  await expect(dialog(page).getByTestId("duplicate-dialog-apply")).toBeDisabled();
  await expect(examples).toHaveCount(0);
  // すべての列に戻して削除する
  await dialog(page).getByTestId("duplicate-all").check();
  await expect(count).toHaveText("重複している 2 行を削除します。残るのは 3 行です");
  await dialog(page).getByTestId("duplicate-dialog-apply").click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toHaveText("3行 × 2列");
  await expect(page.getByTestId("notice")).toHaveText("重複している 2 行を削除しました");
  await expect.poll(() => columnText(page, 0, 3)).toEqual(["東京", "大阪", "大阪"]);

  await page.keyboard.press("ControlOrMeta+KeyZ");
  await expect(size(page)).toHaveText("5行 × 2列");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["東京", "東京", "大阪", "東京"]);
});

test("絞り込んでも隠れた行の重複例が出る。閉じても表と履歴を変えない", async ({ page }) => {
  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-min").fill("300");
  await page.getByTestId("filter-min").press("Enter");
  await expect(size(page)).toContainText("2 / 5行を表示");

  await (await ribbonButton(page, "重複を削除")).click();
  await expect(dialog(page)).toContainText("隠れている行も含めて");
  const examples = dialog(page).getByTestId("duplicate-preview").locator("tbody tr");
  await expect(examples).toHaveCount(2);
  await expect(examples.last().locator("th, td")).toHaveText(["1", "4", /東京.*100/]);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("2 / 5行を表示");
  await page.getByTestId("filter-clear-all").click();
  await expect.poll(() => columnText(page, 1, 5)).toEqual(["100", "100", "300", "100", "400"]);
  await expect(headerButton(page, "元に戻す")).toBeDisabled();
});

test("重複がなければ、そう出して削除できない", async ({ page }) => {
  await (await ribbonButton(page, "重複を削除")).click();
  await dialog(page).getByRole("checkbox", { name: "支店" }).uncheck();
  // 金額だけ：100 が3つあるので重複 2
  await expect(dialog(page).getByTestId("duplicate-count")).toHaveText("重複している 2 行を削除します。残るのは 3 行です");
  await dialog(page).getByTestId("duplicate-dialog-apply").click();
  await (await ribbonButton(page, "重複を削除")).click();
  await expect(dialog(page).getByTestId("duplicate-count")).toHaveText("重複している行はありません");
  await expect(dialog(page).getByTestId("duplicate-dialog-apply")).toBeDisabled();
});

test("空行も件数に含め、一番上の空行だけを残す。元に戻すと空行も戻る", async ({ page }) => {
  // 下に空行を2つ足す。CSVの読み込みでは空行が除かれるため、画面で追加する
  await clickCell(page, 4, 0);
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(size(page)).toHaveText("6行 × 2列");
  await page.keyboard.press("ControlOrMeta+Alt+KeyG");
  await expect(size(page)).toHaveText("7行 × 2列");

  await (await ribbonButton(page, "重複を削除")).click();
  await expect(dialog(page).getByTestId("duplicate-count")).toHaveText("重複している 3 行を削除します。残るのは 4 行です");
  await dialog(page).getByTestId("duplicate-dialog-apply").click();
  await expect(size(page)).toHaveText("4行 × 2列");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["東京", "大阪", "大阪", ""]);

  await page.keyboard.press("ControlOrMeta+KeyZ");
  await expect(size(page)).toHaveText("7行 × 2列");
});

test("重複がある列でも右クリックには重複削除を出さず、リボンで削除すると印が消える", async ({ page }) => {
  await openFileSettings(page, "健康診断");
  await page.getByRole("checkbox", { name: "重複する値" }).click();
  await page.keyboard.press("Escape");
  const grid = page.getByRole("grid");
  const rect = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(0)!);
  const hoverMark = async () => {
    await page.mouse.move((rect.left + rect.right) / 2, rect.top + CHECK_HEIGHT / 2);
    return grid.getAttribute("title");
  };
  const title = "重複する値があります";
  await expect.poll(hoverMark).toBe(title);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  await expect(page.getByRole("menu", { name: "列のメニュー" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "重複を削除…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await (await ribbonButton(page, "重複を削除")).click();
  await dialog(page).getByRole("checkbox", { name: "金額" }).uncheck();
  await expect(dialog(page).getByTestId("duplicate-count")).toContainText("重複している 3 行");
  await dialog(page).getByTestId("duplicate-dialog-apply").click();
  await expect(size(page)).toHaveText("2行 × 2列");
  await expect.poll(hoverMark).not.toBe(title);
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await expect(size(page)).toHaveText("5行 × 2列");
  await expect.poll(hoverMark).toBe(title);
});
