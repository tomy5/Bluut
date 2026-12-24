import { readFileSync } from "node:fs";
import { expect, test, type Page } from "../fixtures";
import { cellText, chooseFileToOpen, clickCell, openApp, openSaved, historyItem, saveBook } from "../helpers";

// 履歴の時点（ディスカッション #107・#116）：1からの番号とメモを付けて残し、保存して開き直しても一覧に出る。
// 時点は「別のブックとして保存」で取り出して開く。「履歴を含めずにコピーを保存」には、過去の値が入らない

async function typeCell(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
}

/** メモを添えて履歴に残す。メモの欄は初め空で、空のままでも残せる */
async function keepSnapshot(page: Page, memo: string, number: number) {
  await (await historyItem(page, "履歴に残す")).click();
  const dialog = page.getByRole("dialog", { name: "履歴に残す" });
  const input = dialog.getByRole("textbox", { name: "メモ" });
  await expect(input).toHaveValue("");
  if (memo !== "") await input.fill(memo);
  await input.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`履歴 ${number} を残しました`, { exact: false })).toBeVisible();
  // 窓を閉じると、フォーカスは押したリボンのボタンに戻る。続けて入力するために、左上のセルを押して表へ戻る
  await expect(page.getByRole("button", { name: "履歴", exact: true })).toBeFocused();
  await clickCell(page, 0, 0, [120]);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
}

test("履歴に残すと未保存になり、保存して開き直すと番号とメモと日時が一覧に出る。時点は別のブックとして取り出せる", async ({ page }) => {
  await openApp(page);
  await typeCell(page, "100");
  await saveBook(page, "売上");
  await expect(await historyItem(page, "履歴を表示")).toBeDisabled();
  await keepSnapshot(page, "締め前", 1);
  await expect(await historyItem(page, "履歴を表示")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "履歴", exact: true })).toBeFocused();
  await clickCell(page, 0, 0, [120]);
  await expect(page.getByTestId("save-status")).not.toHaveAttribute("data-status", "saved");
  await typeCell(page, "200");
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
  const file = await saveBook(page, "売上");

  await openSaved(page, file);
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
  await (await historyItem(page, "履歴を表示")).click();
  const list = page.getByRole("dialog", { name: "履歴" });
  const row = list.getByTestId("snapshot-1");
  await expect(row).toContainText("締め前");
  await expect(row).toContainText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  await expect(row).toContainText(/Bluut \d+\.\d+\.\d+/);
  // 履歴の一覧には番号、日時、メモの3列だけを表示する
  await expect(list.getByRole("columnheader")).toHaveText(["番号", "残した日時", "メモ"]);

  const downloading = page.waitForEvent("download");
  await row.getByRole("button", { name: "履歴 1 を別のブックとして保存" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("売上_履歴1.bluut");
  await list.getByRole("button", { name: "閉じる" }).click();
  // 取り出しても、今のブックは保存済みのまま
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved");

  await chooseFileToOpen(page, { name: download.suggestedFilename(), mimeType: "application/octet-stream", buffer: readFileSync(await download.path()) });
  await expect(page.getByTestId("book-name")).toHaveText("売上_履歴1");
  await expect.poll(() => cellText(page, 0, 0)).toBe("100");
});

test("一覧は新しい順。メモの変更と削除は ⌘Z で戻せ、消した番号は使い回さない", async ({ page }) => {
  await openApp(page);
  await typeCell(page, "1");
  await keepSnapshot(page, "一つ目", 1);
  await keepSnapshot(page, "", 2);

  await (await historyItem(page, "履歴を表示")).click();
  const list = page.getByRole("dialog", { name: "履歴" });
  await expect(list.locator("tbody tr")).toHaveText([/^2/, /^1.*一つ目/]);

  await list.getByRole("button", { name: "履歴 1 のメモを変える" }).click();
  const input = list.getByRole("textbox", { name: "履歴 1 のメモを変える" });
  await expect(input).toHaveValue("一つ目");
  await input.fill("締め前");
  await input.press("Enter");
  await expect(list.getByTestId("snapshot-1")).toContainText("締め前");

  await list.getByRole("button", { name: "履歴 2 を削除" }).click();
  await expect(list.getByTestId("snapshot-2")).toHaveCount(0);
  await expect(page.getByText(/履歴 2 を削除しました。(⌘Z|Ctrl\+Z) で元に戻せます/)).toBeVisible();
  await list.getByRole("button", { name: "閉じる" }).click();

  // 削除を戻すと、同じ番号で戻る
  await page.keyboard.press("ControlOrMeta+z");
  await (await historyItem(page, "履歴を表示")).click();
  await expect(list.getByTestId("snapshot-2")).toBeVisible();
  await list.getByRole("button", { name: "閉じる" }).click();
  // メモの変更を戻す
  await page.keyboard.press("ControlOrMeta+z");
  await (await historyItem(page, "履歴を表示")).click();
  await expect(list.getByTestId("snapshot-1")).toContainText("一つ目");
  await list.getByRole("button", { name: "履歴 2 を削除" }).click();
  await list.getByRole("button", { name: "閉じる" }).click();
  await clickCell(page, 0, 0, [120]);

  // 2 を消しても、次は 3
  await keepSnapshot(page, "", 3);
  await (await historyItem(page, "履歴を表示")).click();
  await list.getByRole("button", { name: "履歴 3 を削除" }).click();
  await list.getByRole("button", { name: "履歴 1 を削除" }).click();
  await list.getByRole("button", { name: "閉じる" }).click();
  await expect(await historyItem(page, "履歴を表示")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(await historyItem(page, "履歴を表示")).toBeEnabled();
});

test("窓が狭く、メモが長く、言葉がフランス語でも、横に動かさずに3つの操作に届く", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 800 });
  await page.goto("/?debug&lang=fr");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // 空のブックは残せないので、値を1つ入れる
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await typeCell(page, "1");
  await page.getByRole("tab", { name: "Fichier" }).click();
  await page.getByRole("button", { name: "Historique", exact: true }).click();
  await page.getByRole("menuitem", { name: "Garder dans l’historique", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Garder dans l’historique" });
  await dialog.getByRole("textbox", { name: "Note" }).fill("Clôture du mois de mars, avant de corriger les retours ".repeat(2).slice(0, 100));
  await dialog.getByRole("textbox", { name: "Note" }).press("Enter");
  await expect(dialog).toBeHidden();

  await page.getByRole("tab", { name: "Fichier" }).click();
  await page.getByRole("button", { name: "Historique", exact: true }).click();
  await page.getByRole("menuitem", { name: "Afficher l’historique" }).click();
  const list = page.getByRole("dialog", { name: "Historique" });
  const scroll = list.locator(".snapshot-scroll");
  await expect(list.getByTestId("snapshot-1")).toBeVisible();
  // 一覧の箱は横に動かない
  expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // 3つの操作は、どれも箱の中に見えている
  const box = (await scroll.boundingBox())!;
  for (const name of ["Modifier la note du point 1 de l’historique", "Enregistrer le point 1 de l’historique comme classeur séparé", "Supprimer le point 1 de l’historique"]) {
    const button = (await list.getByRole("button", { name }).boundingBox())!;
    expect(button.x).toBeGreaterThanOrEqual(box.x);
    expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  }
});

test("履歴を含めずにコピーを保存すると、過去の時点にしかない値は入らず、今のブックの保存の状態も変わらない", async ({ page }) => {
  await openApp(page);
  await typeCell(page, "旧住所");
  await saveBook(page, "名簿");
  await keepSnapshot(page, "引っ越し前", 1);
  await typeCell(page, "新住所");
  const before = await page.getByTestId("save-status").getAttribute("data-status");

  const downloading = page.waitForEvent("download");
  await (await historyItem(page, "履歴なしで保存")).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("名簿.bluut");
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", before!);
  // 今のブックには保存していない変更があるので、保存してからコピーを開く（開くときに保存するかを聞かれないように）
  await saveBook(page, "名簿");

  await chooseFileToOpen(page, { name: "コピー.bluut", mimeType: "application/octet-stream", buffer: readFileSync(await download.path()) });
  await expect(page.getByTestId("book-name")).toHaveText("コピー");
  await expect.poll(() => cellText(page, 0, 0)).toBe("新住所");
  await expect(await historyItem(page, "履歴を表示")).toBeDisabled();
  await expect(await historyItem(page, "履歴に残す")).toBeEnabled();
});
