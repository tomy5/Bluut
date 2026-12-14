import { expect, test, type Page } from "../fixtures";
import { columnText, cellCenter, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "../helpers";

// 商品（文字）・金額（数値）・日付。金額の5行目は空
const SALES = "商品,金額,日付\n品10,300,2026/03/01\nりんご,100,2026/01/15\n品2,500,2025/12/31\nみかん,100,2026/02/01\nぶどう,,2026/04/01\n";

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("ショートカットキーの降順・昇順で、選んだ列の値で行ごと並べ替える。空のセルは一番下。元に戻すと前の順", async ({ page }) => {
  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyO");
  await expect(page.getByTestId("notice")).toHaveText("「金額」で降順に並べ替えました");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  expect(await columnText(page, 1, 5)).toEqual(["500", "300", "100", "100", ""]);

  // 昇順。同じ値（100）の行は今の順のまま、空のセルはやはり一番下
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);

  // 元に戻すと、降順の結果、最初の順へ戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：「金額」で昇順に並べ替え");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["品10", "りんご", "品2", "みかん", "ぶどう"]);
});

test("列の見出しの右クリックと、ショートカットキーで並べ替える。文字は数字を数として比べる", async ({ page }) => {
  // 見出しを右クリックして、商品の列を昇順に
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click((await cellCenter(page, 0, 0)).x, box.y + 36, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "昇順で並べ替え" }).click();
  // 「品2」は「品10」より前
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["ぶどう", "みかん", "りんご", "品2", "品10"]);

  // 日付の列を ⇧⌥⌘O で降順（新しい順）に
  await clickCell(page, 0, 2);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyO");
  await expect(page.getByTestId("notice")).toHaveText("「日付」で降順に並べ替えました");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["ぶどう", "品10", "みかん", "りんご", "品2"]);
});

test("右端の空の列では並べ替えられず、理由を出す。並べ替えた順は保存して開き直しても残る", async ({ page }) => {
  await clickCell(page, 0, 3);
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect(page.getByTestId("notice")).toHaveText(
    "昇順で並べ替え：並べ替えに使う列を選んでください",
  );

  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
});

const sortState = (page: Page, col: number) => page.evaluate((c) => window.__frogel!.grid!.sortState(c), col);

async function openHeaderMenu(page: Page, col: number) {
  const grid = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const cell = (await page.evaluate((c) => window.__frogel!.grid!.cellBox(0, c), col))!;
  await page.mouse.move(grid.x + cell.x + cell.width / 2, grid.y + 34);
  const button = (await page.evaluate((c) => window.__frogel!.grid!.headerButtonBox(c, "filter"), col))!;
  await page.mouse.click(grid.x + button.x + button.width / 2, grid.y + button.y + button.height / 2);
  const menu = page.getByTestId("filter-popover");
  await expect(menu).toBeVisible();
  return menu;
}

async function sortAmount(page: Page, direction: "昇順" | "降順") {
  const menu = await openHeaderMenu(page, 1);
  const sort = menu.getByRole("button", { name: direction + "で並べ替え" });
  await expect(sort).toHaveAttribute("title", direction === "昇順" ? /^(⌥⌘O|Ctrl\+Alt\+O)$/ : /^(⇧⌥⌘O|Ctrl\+Alt\+Shift\+O)$/);
  await sort.click();
  await expect(menu).toHaveCount(0);
}

test("商品を選んでいても、金額の絞り込みメニューから金額で昇順・降順を選べる。値を直すと印が消える", async ({ page }) => {
  await clickCell(page, 0, 0);
  expect(await sortState(page, 0)).toBe("idle");
  expect(await sortState(page, 1)).toBe("hidden");
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.move((await cellCenter(page, 0, 1)).x, box.y + 34);
  await expect.poll(() => sortState(page, 1)).toBe("idle");
  const button = (await page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "filter")))!;
  await page.mouse.move(box.x + button.x + button.width / 2, box.y + button.y + button.height / 2);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", "「金額」で並べ替え・絞り込み");
  await sortAmount(page, "昇順");
  await expect(page.getByTestId("notice")).toHaveText("「金額」で昇順に並べ替えました");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
  await expect.poll(() => sortState(page, 1)).toBe("asc");
  // どの列で並べ替えたかが分かるよう、その列全体を選ぶ
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.selection)).toEqual({ anchor: { row: 0, col: 1 }, focus: { row: 4, col: 1 } });
  // 列の設定は開かない
  await expect(page.getByRole("complementary", { name: "列の設定" })).toHaveCount(0);

  await sortAmount(page, "降順");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  await expect.poll(() => sortState(page, 1)).toBe("desc");
  await sortAmount(page, "昇順");
  await expect.poll(() => sortState(page, 1)).toBe("asc");

  // マウスを離しても、並べ替えた列の印は残る
  await page.mouse.move(box.x + 10, box.y + 200);
  await expect.poll(() => sortState(page, 1)).toBe("asc");

  // 元に戻すと前の向きの印に戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => sortState(page, 1)).toBe("desc");

  // 値を直すと、もう並んでいるとは言えないので印を消す。メニューから次の向きを選び直せる
  await clickCell(page, 0, 2);
  await page.keyboard.type("2026/05/05");
  await page.keyboard.press("Enter");
  await expect.poll(() => sortState(page, 1)).toBe("hidden");
  await sortAmount(page, "昇順");
  await expect(page.getByTestId("notice")).toHaveText("「金額」で昇順に並べ替えました");
});

test("絞り込みメニューを開いている間は、降順のショートカットもメニューを開いた列に効く", async ({ page }) => {
  await clickCell(page, 0, 0);
  const menu = await openHeaderMenu(page, 1);
  await expect(menu).toContainText("「金額」で絞り込む");
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyO");
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("notice")).toHaveText("「金額」で降順に並べ替えました");
  await expect.poll(() => columnText(page, 1, 5)).toEqual(["500", "300", "100", "100", ""]);
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  expect(await sortState(page, 1)).toBe("desc");
});

test("複数の列で並べ替える窓：上の列から順に並べ、同じ値の行は下の列で並べる。見出しに順番を出す", async ({ page }) => {
  await clickCell(page, 0, 1);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyS");
  const dialog = page.getByRole("dialog", { name: "複数の列で並べ替え" });
  // 初めは今の列（金額）の昇順
  await expect(dialog.getByLabel("1番目に並べる列").locator("option:checked")).toHaveText("金額");
  await expect(dialog.getByLabel("1番目の列の向き")).toHaveValue("asc");

  // 2つ目に商品（昇順）を足す。金額が同じ 100 の「りんご」「みかん」は商品の順になる
  await dialog.getByRole("button", { name: "並べる列を足す" }).click();
  await dialog.getByLabel("2番目に並べる列").selectOption({ label: "商品" });
  await dialog.getByRole("button", { name: "並べ替える" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("notice")).toHaveText("「金額」の昇順→「商品」の昇順で並べ替えました");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["みかん", "りんご", "品10", "品2", "ぶどう"]);
  // 見出しの並べ替えの印に 1・2 の順番を添える
  expect(await page.evaluate(() => [window.__frogel!.grid!.sortPosition(1), window.__frogel!.grid!.sortPosition(0)])).toEqual([1, 2]);
  expect(await sortState(page, 0)).toBe("asc");

  // 開き直すと今の指定が入っている。商品を上に動かすと、商品の順が先になる
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click((await cellCenter(page, 0, 1)).x, box.y + 36, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "複数の列で並べ替え…" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await dialog.getByRole("listitem").nth(1).getByRole("button", { name: "上へ" }).click();
  await expect(dialog.getByLabel("1番目に並べる列").locator("option:checked")).toHaveText("商品");
  // すべての列を選んだら、もう足せない
  await dialog.getByRole("button", { name: "並べる列を足す" }).click();
  await expect(dialog.getByRole("button", { name: "並べる列を足す" })).toBeDisabled();
  await dialog.getByRole("listitem").nth(2).getByRole("button", { name: "この列を外す" }).click();
  await dialog.getByRole("button", { name: "並べ替える" }).click();
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["ぶどう", "みかん", "りんご", "品2", "品10"]);

  // 元に戻すと前の並びと印に戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：「商品」の昇順→「金額」の昇順で並べ替え");
  await expect.poll(() => columnText(page, 0, 5)).toEqual(["みかん", "りんご", "品10", "品2", "ぶどう"]);

  // リボンの「ホーム」→「並べ替え」でも開ける
  await (await ribbonButton(page, "並べ替え")).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Esc で閉じると何もしない
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyS");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await columnText(page, 0, 5)).toEqual(["みかん", "りんご", "品10", "品2", "ぶどう"]);
});

test("列名の右端から絞り込み、同じメニューで降順に並べ替えても条件を保つ", async ({ page }) => {
  await clickCell(page, 0, 1);
  const filter = (await page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "filter")))!;
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 1)))!;
  expect(filter.y + filter.height / 2).toBe(34);
  expect(filter.x + filter.width).toBeCloseTo(cell.x + cell.width - 4, 0);

  await openHeaderMenu(page, 1);
  await page.getByTestId("filter-min").fill("300");
  await page.getByTestId("filter-apply").click();
  await expect.poll(() => columnText(page, 1, 2)).toEqual(["300", "500"]);
  // 並べ替えボタン上の Enter は、条件入力欄の Enter と区別する。
  const menu = await openHeaderMenu(page, 1);
  await menu.getByRole("button", { name: "降順で並べ替え" }).press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => columnText(page, 1, 2)).toEqual(["500", "300"]);
  await expect(page.getByTestId("table-size")).toContainText("2 / 5行を表示");
  expect(await sortState(page, 1)).toBe("desc");
  expect(await page.evaluate(() => window.__frogel!.grid!.filterButtonState(1))).toBe("on");
  await openHeaderMenu(page, 1);
  await expect(page.getByTestId("filter-min")).toHaveValue("300");
  await page.getByTestId("filter-remove").click();
  await expect.poll(() => columnText(page, 1, 5)).toEqual(["500", "300", "100", "100", ""]);
});
