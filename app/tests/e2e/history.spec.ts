import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { cellText, chooseFileToOpen, clickCell, openApp, openSaved, ribbonButton, saveBook } from "./helpers";

// 履歴の時点（ディスカッション #107）：名前を付けて残し、保存して開き直しても一覧に出る。
// 時点は「別のブックとして保存」で取り出して開く。「履歴を含めずにコピーを保存」には、過去の値が入らない

async function typeCell(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
}

async function keepSnapshot(page: Page, name: string) {
  await (await ribbonButton(page, "履歴に残す")).click();
  const dialog = page.getByRole("dialog", { name: "履歴に残す" });
  const input = dialog.getByRole("textbox", { name: "名前" });
  // 初めの名前は、残す日時（ISO の書き方）
  await expect(input).toHaveValue(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  await input.fill(name);
  await input.press("Enter");
  await expect(dialog).toBeHidden();
  // 窓を閉じると、フォーカスは押したリボンのボタンに戻る。続けて入力するために、左上のセルを押して表へ戻る
  await expect(page.getByRole("button", { name: "履歴に残す", exact: true })).toBeFocused();
  await clickCell(page, 0, 0, [120]);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
}

test("履歴に残すと未保存になり、保存して開き直すと一覧に出る。時点は別のブックとして取り出せる", async ({ page }) => {
  const errors = await openApp(page);
  await typeCell(page, "100");
  await saveBook(page, "売上");
  await keepSnapshot(page, "締め前");
  await expect(page.getByTestId("save-status")).not.toHaveAttribute("data-status", "saved");
  await typeCell(page, "200");
  const file = await saveBook(page, "売上");

  await openSaved(page, file);
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
  await (await ribbonButton(page, "履歴")).click();
  const list = page.getByRole("dialog", { name: "履歴" });
  const row = list.getByRole("row", { name: /締め前/ });
  await expect(row).toContainText("テーブル 1・行 1");

  const downloading = page.waitForEvent("download");
  await row.getByRole("button", { name: "別のブックとして保存" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("売上 - 締め前.frogel");
  await list.getByRole("button", { name: "閉じる" }).click();
  // 取り出しても、今のブックは保存済みのまま
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved");

  await chooseFileToOpen(page, { name: download.suggestedFilename(), mimeType: "application/octet-stream", buffer: readFileSync(await download.path()) });
  await expect(page.getByTestId("book-name")).toHaveText("売上 - 締め前");
  await expect.poll(() => cellText(page, 0, 0)).toBe("100");
  expect(errors).toEqual([]);
});

test("名前の変更と削除は ⌘Z で戻せる。同じ名前では残せない", async ({ page }) => {
  const errors = await openApp(page);
  await typeCell(page, "1");
  await keepSnapshot(page, "一つ目");

  await (await ribbonButton(page, "履歴に残す")).click();
  const dialog = page.getByRole("dialog", { name: "履歴に残す" });
  await dialog.getByRole("textbox", { name: "名前" }).fill("一つ目");
  await dialog.getByRole("textbox", { name: "名前" }).press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("一つ目");
  await dialog.getByRole("button", { name: "キャンセル" }).click();

  await (await ribbonButton(page, "履歴")).click();
  const list = page.getByRole("dialog", { name: "履歴" });
  await list.getByRole("row", { name: /一つ目/ }).getByRole("button", { name: "名前を変える" }).click();
  await list.getByRole("textbox", { name: "名前を変える" }).fill("締め前");
  await list.getByRole("textbox", { name: "名前を変える" }).press("Enter");
  await expect(list.getByRole("row", { name: /締め前/ })).toBeVisible();
  await list.getByRole("row", { name: /締め前/ }).getByRole("button", { name: "削除" }).click();
  await expect(list.getByText("まだ履歴はありません", { exact: false })).toBeVisible();
  await list.getByRole("button", { name: "閉じる" }).click();

  await page.keyboard.press("ControlOrMeta+z");
  await (await ribbonButton(page, "履歴")).click();
  await expect(list.getByRole("row", { name: /締め前/ })).toBeVisible();
  await list.getByRole("button", { name: "閉じる" }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await (await ribbonButton(page, "履歴")).click();
  await expect(list.getByRole("row", { name: /一つ目/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("履歴を含めずにコピーを保存すると、過去の時点にしかない値は入らず、今のブックの保存の状態も変わらない", async ({ page }) => {
  const errors = await openApp(page);
  await typeCell(page, "旧住所");
  await saveBook(page, "名簿");
  await keepSnapshot(page, "引っ越し前");
  await typeCell(page, "新住所");
  const before = await page.getByTestId("save-status").getAttribute("data-status");

  const downloading = page.waitForEvent("download");
  await (await ribbonButton(page, "履歴なしで保存")).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("名簿.frogel");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", before!);
  // 今のブックには保存していない変更があるので、保存してからコピーを開く（開くときに保存するかを聞かれないように）
  await saveBook(page, "名簿");

  await chooseFileToOpen(page, { name: "コピー.frogel", mimeType: "application/octet-stream", buffer: readFileSync(await download.path()) });
  await expect(page.getByTestId("book-name")).toHaveText("コピー");
  await expect.poll(() => cellText(page, 0, 0)).toBe("新住所");
  await (await ribbonButton(page, "履歴")).click();
  await expect(page.getByRole("dialog", { name: "履歴" }).getByText("まだ履歴はありません", { exact: false })).toBeVisible();
  expect(errors).toEqual([]);
});
