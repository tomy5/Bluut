import { expect, test, type Page } from "../fixtures";
import { COLUMN_NAME_Y, cellCenter, columnText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../helpers";

// 支店（文字）・金額（数値）
const SALES = "支店,金額\n東京,1200\n大阪,300\n東京,800\n名古屋,500\n東京,200\n";
const W = [120, 120];

const rowLabels = (page: Page, rows: number) =>
  page.evaluate((n) => Array.from({ length: n }, (_, r) => window.__frogel!.grid!.rowLabel(r)), rows);

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("⇧⌘L の絞り込みで値を選ぶと、合う行だけを見せ、行番号は絞り込む前の番号。「すべて表示」で戻る", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const popover = page.getByTestId("filter-popover");
  await expect(popover).toContainText("「支店」で絞り込む");
  // 多い順に、行数と一緒に出る
  await expect(page.getByTestId("filter-values").locator("li")).toHaveText(["東京3", "大阪1", "名古屋1"]);
  await popover.getByRole("checkbox", { name: /大阪/ }).uncheck();
  await popover.getByRole("checkbox", { name: /名古屋/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(popover).toHaveCount(0);
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["1200", "800", "200"]);
  await expect.poll(() => rowLabels(page, 4)).toEqual(["1", "3", "5", ""]);
  expect(await page.evaluate(() => window.__frogel!.grid!.filterButtonState(0))).toBe("on");
  // 見た目だけの操作なので、元に戻す対象にしない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();
  await page.getByTestId("filter-clear-all").click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 2列");
  await expect.poll(() => rowLabels(page, 2)).toEqual(["1", "2"]);
});

test("「重複する値」で絞り込むと、最初の行を含む東京の3行が残る", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-kind").selectOption({ label: "重複する値" });
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  await expect.poll(() => rowLabels(page, 3)).toEqual(["1", "3", "5"]);
});

test("見出しの絞り込みボタンから数値の範囲で絞り込み、読めない値は理由を出す。列の条件を消せる", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  const box = (await grid.boundingBox())!;
  // 選んでいるセルの列（とマウスを乗せた列）の見出しに、絞り込みのボタンが出る
  expect(await page.evaluate(() => window.__frogel!.grid!.filterButtonState(1))).toBe("hidden");
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 1)))!;
  await page.mouse.move(box.x + cell.x + cell.width / 2, box.y + COLUMN_NAME_Y);
  expect(await page.evaluate(() => window.__frogel!.grid!.filterButtonState(1))).toBe("off");
  await clickCell(page, 0, 1, W);
  expect(await page.evaluate(() => window.__frogel!.grid!.filterButtonState(1))).toBe("off");
  const button = (await page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "filter")))!;
  await page.mouse.click(box.x + button.x + button.width / 2, box.y + button.y + button.height / 2);
  await page.getByTestId("filter-min").fill("たくさん");
  await page.getByTestId("filter-min").press("Enter");
  await expect(page.getByTestId("filter-error")).toContainText("「以上」の値が正しくありません");
  await page.getByTestId("filter-min").fill("500");
  await page.getByTestId("filter-max").fill("1,000");
  await page.getByTestId("filter-max").press("Enter");
  await expect(page.getByTestId("table-size")).toContainText("2 / 5行を表示");
  await expect.poll(() => columnText(page, 0, 2)).toEqual(["東京", "名古屋"]);
  await clickCell(page, 0, 0, W);
  expect(await page.evaluate(() => window.__frogel!.grid!.filterButtonState(1))).toBe("on");
  // 同じボタンで欄を開き直すと、今の条件が入っている。「条件を消す」で戻る
  await page.mouse.click(box.x + button.x + button.width / 2, box.y + button.y + button.height / 2);
  await expect(page.getByTestId("filter-min")).toHaveValue("500");
  await page.getByTestId("filter-remove").click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 2列");
});

test("日付の年・月を展開し、月ごとの選択と日ごとの解除を組み合わせる。空のセルは別に選べる", async ({ page }) => {
  await importCsv(page, csv("予定.csv", "日付,順番\n2026-01-02,1\n2025-01-02,2\n2026-02-01,3\n2026-01-01,4\n,5\n2026-01-02,6\n"));
  await waitForGridDrawn(page);
  const open = async () => {
    await clickCell(page, 0, 0);
    await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  };
  const menu = page.getByTestId("filter-popover");
  const box = (name: string) => menu.getByRole("checkbox", { name, exact: true });
  const expand = (name: string) => menu.getByRole("button", { name, exact: true }).click();
  await open();
  await expect(box("2026年")).toBeChecked();
  await expect(box("1月")).toBeHidden();
  await box("すべて選ぶ").uncheck();
  await expand("2026年");
  await box("1月").check();
  await expect(box("2026年")).toHaveJSProperty("indeterminate", true);
  await expand("2026年1月");
  await expect(box("2日")).toBeChecked();
  await box("1日").uncheck();
  await expect(box("1月")).toHaveJSProperty("indeterminate", true);
  await box("空のセル").check();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 6行を表示");
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["1", "5", "6"]);

  await open();
  await expect(box("2026年")).toHaveJSProperty("indeterminate", true);
  await box("2025年").check();
  await page.getByTestId("filter-apply").click();
  await expect.poll(() => columnText(page, 1, 4)).toEqual(["1", "2", "5", "6"]);
});

for (const [type, time] of [["日付", ""], ["日時", " 12:30"]] as const) {
  test(`${type}が1000日を超えても年・月を展開して最後の日を選べる`, async ({ page }) => {
    const rows = Array.from({ length: 1001 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 0, 1 - 1000 + i)).toISOString().slice(0, 10);
      return `${day}${time},行${i + 1}`;
    });
    await importCsv(page, csv("予定.csv", `${type},番号\n${rows.join("\n")}\n`));
    await waitForGridDrawn(page);
    await clickCell(page, 0, 0);
    await page.keyboard.press("ControlOrMeta+Shift+KeyL");
    const menu = page.getByTestId("filter-popover");
    await menu.getByRole("checkbox", { name: "すべて選ぶ" }).uncheck();
    await menu.getByRole("button", { name: "2026年", exact: true }).click();
    await menu.getByRole("button", { name: "2026年1月", exact: true }).click();
    await menu.getByRole("checkbox", { name: "1日", exact: true }).check();
    await page.getByTestId("filter-apply").click();
    await expect.poll(() => columnText(page, 1, 1)).toEqual(["行1001"]);
  });
}

test("日付の検索結果だけをまとめて選び、範囲指定や並べ替えにも切り替えられる", async ({ page }) => {
  await importCsv(page, csv("日程.csv", "日付,順番\n2026-02-01,1\n2026-01-02,2\n2025-01-01,3\n2026-01-01,4\n2026-11-01,5\n"));
  await waitForGridDrawn(page);
  const menu = page.getByTestId("filter-popover");
  const all = menu.getByRole("checkbox", { name: "すべて選ぶ" });
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await all.uncheck();
  await page.getByTestId("filter-search").fill("1月");
  await expect(menu.getByRole("checkbox", { name: "1月", exact: true })).toHaveCount(2);
  await expect(menu.getByRole("checkbox", { name: "11月", exact: true })).toHaveCount(0);
  await page.getByTestId("filter-search").fill("2026-01");
  await all.check();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("2 / 5行を表示");
  await expect.poll(() => columnText(page, 1, 2)).toEqual(["2", "4"]);
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-kind").selectOption("range");
  await page.getByTestId("filter-min").fill("2026-02-01");
  await menu.getByRole("button", { name: "昇順で並べ替え" }).click();
  await expect.poll(() => columnText(page, 1, 2)).toEqual(["4", "2"]);
});

test("日時の一覧では選んだ日の全時刻を表示し、範囲に切り替えると時刻まで指定できる", async ({ page }) => {
  await importCsv(page, csv("受付.csv", "受付日時,番号\n2026-01-01 00:00,1\n2026-01-01 12:30,2\n2026-01-01 23:59:59.999,3\n2026-01-02 00:00,4\n,5\n"));
  await waitForGridDrawn(page);
  const menu = page.getByTestId("filter-popover");
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await menu.getByRole("checkbox", { name: "すべて選ぶ" }).uncheck();
  await menu.getByRole("button", { name: "2026年", exact: true }).click();
  await menu.getByRole("button", { name: "2026年1月", exact: true }).click();
  await menu.getByRole("checkbox", { name: "1日", exact: true }).check();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["1", "2", "3"]);

  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-kind").selectOption("range");
  await page.getByTestId("filter-min").fill("2026-01-01 12:30");
  await page.getByTestId("filter-max").fill("2026-01-01 12:59");
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("1 / 5行を表示");
  await expect.poll(() => columnText(page, 1, 1)).toEqual(["2"]);
});

test("絞り込みで全行が隠れると健康診断は使えないが、テーブル全体の重複は調べられる", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-min").fill("2000");
  await page.getByTestId("filter-min").press("Enter");
  await expect(page.getByTestId("table-size")).toContainText("0 / 5行を表示");
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyH");
  await expect(page.getByTestId("notice")).toContainText("健康診断…：対象の行に値がありません");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(await ribbonButton(page, "重複を削除")).toBeEnabled();
});

test("右クリックの「この値で絞り込む」。直して条件に合わなくなった行は見せたまま数え、「絞り込み直す」で隠す", async ({ page }) => {
  const { x, y } = await cellCenter(page, 0, 0, W);
  await page.mouse.click(x, y, { button: "right" });
  await page.getByRole("menuitem", { name: "この値で絞り込む" }).click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  // 2行目（元の3行目）の支店を直す
  await clickCell(page, 1, 0, W);
  await page.keyboard.type("福岡");
  await page.keyboard.press("Enter");
  await expect.poll(() => columnText(page, 0, 3)).toEqual(["東京", "福岡", "東京"]);
  await expect(page.getByTestId("filter-stale")).toContainText("条件に合わない行が1行あります");
  await page.getByTestId("filter-reapply").click();
  await expect(page.getByTestId("table-size")).toContainText("2 / 5行を表示");
  await expect(page.getByTestId("filter-stale")).toHaveCount(0);
});

test("絞り込み中の貼り付け・行の削除は見えている行だけに効き、隠れた行は変えない。検索の欄にもそう出す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+l");
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /大阪/ }).uncheck();
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /名古屋/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  // 見えている 1〜3 行目の金額に貼る（隠れた 大阪・名古屋 の行には入らない）
  await clickCell(page, 0, 1, W);
  await page.evaluate(() => window.__frogel!.grid!.pasteText("1\n2\n3"));
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["1", "2", "3"]);
  // 見えている 2 行目を消す
  await clickCell(page, 1, 0, W);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyG");
  await expect(page.getByTestId("table-size")).toContainText("2 / 4行を表示");
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByTestId("find-filtered")).toHaveText("絞り込み中の行だけを探し、置き換えます");
  await page.getByTestId("find-input").press("Escape");
  await page.getByTestId("filter-clear-all").click();
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["東京", "大阪", "名古屋", "東京"]);
  await expect.poll(() => columnText(page, 1, 4)).toEqual(["1", "300", "500", "3"]);
});

test("以前登録したクイックアクセスの「絞り込み」で選んだ列の絞り込みを開く", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("frogel.quickAccess", JSON.stringify(["filter"])));
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 1, W);
  await page.getByRole("toolbar", { name: "クイックアクセスツールバー" }).getByRole("button", { name: "絞り込み" }).click();
  await expect(page.getByTestId("filter-popover")).toContainText("「金額」で絞り込む");
});
