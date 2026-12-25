import { expect, test, type Page } from "../fixtures";
import { HEADER_HEIGHT, cellHidden, cellText, clickCell, csv, importCsv, openApp, openColumnMenu, openSaved, headerButton, ribbonButton, saveBook, waitForGridDrawn } from "../helpers";

const BRANCHES = "支店,担当者,金額\n東京,佐藤,100\n東京,佐藤,200\n東京,鈴木,300\n大阪,鈴木,400\n大阪,鈴木,500\n";

/** 列 col の1〜5行目が、隠れているか */
const hiddenRows = (page: Page, col: number) => Promise.all([0, 1, 2, 3, 4].map((r) => cellHidden(page, r, col)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("「グループ化」で上の行と同じ値を見えなくする。値は残り、選んだセルは見せる。列ごとに別々に決め、左の列には左右されない", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);

  // 旧ショートカットでは切り替わらず、「操作を探す」にも列単体の操作はない
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Alt+Digit9");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "操作を探す" });
  await palette.getByRole("combobox").fill("グループ化");
  await expect(palette.locator(".palette-label")).toHaveText(["すべての列をグループ化"]);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  const menu = await openColumnMenu(page, 0);
  const group = menu.getByRole("menuitem", { name: "グループ化", exact: true });
  await expect(group).not.toHaveAttribute("title");
  await group.click();
  // 選んでいる1行目は隠さない対象でもあるが、上に行がないのでもともと見える
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  // 値は消えていない
  expect(await cellText(page, 1, 0)).toBe("東京");
  // 隠している行の上の横線は引かない（結合したセルのように見せる）。値が変わる境目と、ほかの列の線は残す
  const merged = (col: number) => Promise.all([0, 1, 2, 3, 4].map((r) => page.evaluate(([r, c]) => window.__bluut!.grid!.isRowLineMerged(r!, c!), [r, col])));
  expect(await merged(0)).toEqual([false, true, true, false, true]);
  expect(await merged(1)).toEqual([false, false, false, false, false]);

  // 右クリックのメニューから、担当者の列も隠す。4行目の「鈴木」は支店が変わっても、担当者が上と同じなので隠す
  await openColumnMenu(page, 1);
  await expect(menu.getByRole("menuitem", { name: "幅を値に合わせる" })).toHaveAttribute("title", /^(⌥⌘7|Ctrl\+Alt\+7)$/);
  await group.click();
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);

  // 選んだセルは、上書きする前に値が分かるように見せる
  await clickCell(page, 1, 0);
  expect(await cellHidden(page, 1, 0)).toBe(false);
  expect(await cellHidden(page, 2, 0)).toBe(true);

  // 支店の列だけ右クリックで解除する。担当者はそのまま
  await openColumnMenu(page, 0);
  await menu.getByRole("menuitem", { name: "グループ化を解除", exact: true }).click();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
  // 見た目の設定なので、元に戻す記録には残さない
  await expect(headerButton(page, "元に戻す")).toBeDisabled();

  // 再び有効にすると、保存して開き直しても残る
  await openColumnMenu(page, 0);
  await group.click();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
});

test("「すべての列をグループ化」で、すべての列を一度に切り替える。一部の列だけオンなら、まずすべてをオンにする", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  // 支店の列だけオンにしておく
  await (await openColumnMenu(page, 0)).getByRole("menuitem", { name: "グループ化", exact: true }).click();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);

  const all = await ribbonButton(page, "すべての列をグループ化");
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("notice")).toHaveText("すべての列をグループ化しました");
  // 金額は値がすべて違うので、何も隠さない
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  expect(await hiddenRows(page, 2)).toEqual([false, false, false, false, false]);
  // 表にフォーカスが戻り、続けて打てる
  await expect(page.getByTestId("cell-editor")).toBeFocused();

  // もう一度押すと、すべての列でやめる
  await (await ribbonButton(page, "すべての列をグループ化")).click();
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, false, false, false, false]);
});

test("スクロールすると、まとまりの値は上の端に貼り付き、まとまりの終わりで次のまとまりに押し上げられる", async ({ page }) => {
  // 東京が150行、そのあと大阪が150行
  const rows = Array.from({ length: 300 }, (_, i) => `${i < 150 ? "東京" : "大阪"},${i + 1}`).join("\n");
  await importCsv(page, csv("支店別.csv", `支店,番号\n${rows}\n`));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  await (await openColumnMenu(page, 0)).getByRole("menuitem", { name: "グループ化", exact: true }).click();
  await expect.poll(() => cellHidden(page, 1, 0)).toBe(true);
  await clickCell(page, 0, 1);
  const sticky = () => page.evaluate(() => window.__bluut!.grid!.stickyRepeat(0));

  // まとまりの途中：一番上にかかっている行（100行目）の値を、見出しのすぐ下に描く。その行の場所には描かない
  await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 28 * 100 + 10));
  await waitForGridDrawn(page);
  await expect.poll(sticky).toEqual({ row: 100, y: HEADER_HEIGHT });
  expect(await cellHidden(page, 100, 0)).toBe(true);
  expect(await cellText(page, 100, 0)).toBe("東京");

  // 東京の最後の行（150行目）が上へ抜けていくところ：値も一緒に押し上げられる（見出しより 10px 上）
  await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 28 * 149 + 10));
  await waitForGridDrawn(page);
  await expect.poll(sticky).toEqual({ row: 149, y: HEADER_HEIGHT - 10 });
  // 大阪のまとまりの最初の行は、ふつうに値を見せる
  expect(await cellHidden(page, 150, 0)).toBe(false);
});

test("「グループ化」は見た目だけの設定なので、閉じるときの確認は出さないが、「未保存」と出す。次に保存するときにいっしょに保存する", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);
  await saveBook(page);
  const status = page.getByTestId("save-status");
  await expect(status).toHaveAttribute("data-status", "saved");

  await clickCell(page, 0, 0);
  await (await openColumnMenu(page, 0)).getByRole("menuitem", { name: "グループ化", exact: true }).click();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  await expect(status).toHaveAttribute("data-status", "unsaved");

  // 保存すれば、開き直しても残る
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
});
