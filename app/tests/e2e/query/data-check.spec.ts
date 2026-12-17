import { expect, test, type Page } from "../fixtures";
import { cellCenter, cellText, clickCell, csv, importCsv, openApp, ribbonButton, startFormulaColumn, waitForGridDrawn } from "../helpers";

// 健康診断（ディスカッション #81）：列ごとに数を数えて並べ、0 でない数を押すと、その列をその条件で絞り込む。
// 見えている行だけを数える。すでに絞り込んでいる列の数は押せず、理由を出す
const DATA = 'コード,支店,金額\nA,東京,100\nA,大阪,\n"B ",東京,300\nB,東京,300\nC,大阪,200\n';

const indicator = (page: Page) => page.getByTestId("data-check-indicator");
const dialog = (page: Page) => page.getByRole("dialog", { name: "健康診断：コード" });
const size = (page: Page) => page.getByTestId("table-size");
/** 窓の表の、列の名前の行のセルの文字（列・空・先頭や末尾の空白・重複する値・数式エラー） */
const rowOf = (page: Page, name: string) => dialog(page).getByTestId("data-check-table").locator("tbody tr").filter({ hasText: name });
const cellsOf = async (page: Page, name: string) => (await rowOf(page, name).locator("th, td").allInnerTexts()).map((s) => s.trim());

async function openCheck(page: Page) {
  await indicator(page).click();
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("コード.csv", DATA));
  await waitForGridDrawn(page);
});

// 列番号の右半分で、背景や数字と区別できる赤・黄の画素を探す。
function headerDots(page: Page, count: number) {
  return page.getByRole("grid").evaluate((element, count) => {
    const canvas = element as HTMLCanvasElement;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const ctx = canvas.getContext("2d")!;
    return Array.from({ length: count }, (_, col) => {
      const cell = window.__frogel!.grid!.cellBox(0, col)!;
      const pixels = ctx.getImageData((cell.x + cell.width / 2) * scale, 0, cell.width / 2 * scale, 20 * scale).data;
      let red = 0, yellow = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
        if (r > b + 70 && g > b + 70) yellow++;
        else if (r > Math.max(g, b) + 70) red++;
      }
      return red > 3 ? "red" : yellow > 3 ? "yellow" : null;
    });
  }, count);
}

async function hoverIssue(page: Page, col: number, title: string) {
  const grid = page.getByRole("grid");
  const rect = await page.evaluate(c => window.__frogel!.grid!.headerScreenRect(c)!, col);
  const center = (rect.left + rect.right) / 2;
  const y = (await grid.boundingBox())!.y + 10;
  await page.mouse.move(center + 11, y);
  await expect(grid).toHaveAttribute("title", title);
  await page.mouse.move(center - 10, y);
  await expect(grid).not.toHaveAttribute("title", title);
}

test("列番号の右では入力規則違反を不可視文字より優先し、空欄や重複には印を付けない", async ({ page }) => {
  await expect.poll(() => headerDots(page, 3)).toEqual(["yellow", null, null]);
  await hoverIssue(page, 0, "文字の前後に空白・タブ・改行などがあります。");
  const rect = await page.evaluate(() => window.__frogel!.grid!.headerScreenRect(0)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  await page.getByRole("menuitem", { name: "入力規則…" }).click();
  const rule = page.getByRole("dialog", { name: "入力規則" });
  await rule.getByRole("textbox", { name: "正規表現" }).fill("^[A-Z]$");
  await rule.getByRole("button", { name: "適用" }).click();
  await expect.poll(() => headerDots(page, 3)).toEqual(["red", null, null]);
  await hoverIssue(page, 0, "入力規則に合わない値があります。");
});

test("セルの末尾に連続して入力した空白と明示的なピリオドを保持する", async ({ page }) => {
  await clickCell(page, 0, 0);
  await page.keyboard.type("C015133");
  await expect(page.getByTestId("cell-editor")).toHaveAttribute("autocorrect", "off");
  await page.keyboard.press("Space");
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("C015133  ");
  await clickCell(page, 1, 0);
  await page.keyboard.type("C013930.");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("C013930.");
});

test("不可視文字の削除で警告が消え、元に戻すと末尾の空白も戻る", async ({ page }) => {
  await openCheck(page);
  await rowOf(page, "コード").getByRole("button", { name: /不可視文字を削除/ }).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => cellText(page, 2, 0)).toBe("B");
  await expect(indicator(page)).toHaveAttribute("data-state", "normal");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 2, 0)).toBe("B ");
  await expect(indicator(page)).toHaveAttribute("data-state", "warning");
});

test("不可視文字を直すと空欄や重複が残っても正常になり、元に戻すと再び警告が出る", async ({ page }) => {
  const check = indicator(page);
  await expect(check).toBeVisible();
  await expect(check).toHaveAccessibleName(/健康診断/);
  await expect(check).toHaveAttribute("data-state", "warning");
  // 診断がすぐ終わる小さい表でも、検査中の表示を確実に確認する。
  await page.evaluate(() => {
    Worker.prototype.postMessage = new Proxy(Worker.prototype.postMessage, {
      apply(post, worker, args) {
        if (args[0]?.type === "dataCheckStatus") {
          Worker.prototype.postMessage = post;
          window.addEventListener("resumeCheck", () => Reflect.apply(post, worker, args), { once: true });
          document.body.dataset.checkPaused = "yes";
          return;
        }
        return Reflect.apply(post, worker, args);
      },
    });
  });
  await clickCell(page, 2, 0);
  await page.keyboard.type("B");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 2, 0)).toBe("B");
  await expect(page.locator("body")).toHaveAttribute("data-check-paused", "yes");
  await expect(check).toHaveAttribute("data-state", "checking");
  await page.evaluate(() => window.dispatchEvent(new Event("resumeCheck")));
  await expect(check).toHaveAttribute("data-state", "normal");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(check).toHaveAttribute("data-state", "warning");
});

test("不可視文字より数式エラーを優先し、計算元の値を直すと警告に戻る", async ({ page }) => {
  await expect(indicator(page)).toHaveAttribute("data-state", "warning");
  await clickCell(page, 0, 2);
  await startFormulaColumn(page);
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("IF(ISBLANK([金額]), 0, 1 / ([金額] - 100))");
  await input.press("ControlOrMeta+Enter");
  await expect(indicator(page)).toHaveAttribute("data-state", "error");
  await expect.poll(() => headerDots(page, 4)).toEqual(["yellow", null, null, "red"]);
  await hoverIssue(page, 3, "この列に数式エラーがあります。");
  await clickCell(page, 0, 2);
  await page.keyboard.type("101");
  await page.keyboard.press("Enter");
  await expect(indicator(page)).toHaveAttribute("data-state", "warning");
  await expect.poll(() => headerDots(page, 4)).toEqual(["yellow", null, null, null]);
});

test("行と列を入れ替えた表示では診断を無効化し、元に戻すと状態も復帰する", async ({ page }) => {
  const toggle = await ribbonButton(page, "行と列を入れ替え");
  await toggle.click();
  await expect(indicator(page)).toBeDisabled();
  await toggle.click();
  await expect(indicator(page)).toHaveAttribute("data-state", "warning");
});

test("0件と対象外は空欄にする。数を押すと窓を閉じて、その列をその条件で絞り込む", async ({ page }) => {
  await expect(size(page)).toHaveText("5行 × 3列");
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("5 行を調べました。");
  await expect(dialog(page).getByRole("columnheader")).toHaveText(["列", "空", "不可視文字", "重複する値", "数式エラー"]);
  expect(await cellsOf(page, "コード")).toEqual(["コード", "", "1削除", "2", ""]);
  // 支店は値が2つだけなので、読み込むときに選択肢の列になる
  expect(await cellsOf(page, "支店")).toEqual(["支店", "", "", "5", ""]);
  expect(await cellsOf(page, "金額")).toEqual(["金額", "1", "", "2", ""]);
  // 件数のボタンが2つと不可視文字の削除ボタン
  await expect(rowOf(page, "コード").getByRole("button")).toHaveCount(3);

  // コードの「重複する値」の 2 を押すと、A の2行に絞り込む
  await rowOf(page, "コード").getByRole("button", { name: /重複する値/ }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("2 / 5行を表示");
});

// 表の実際の背景色を確認する。選択枠と文字を避け、セル上端の内側を読む。
function cellPaint(page: Page, row: number, col: number) {
  return page.getByRole("grid").evaluate((element, { row, col }) => {
    const canvas = element as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const cell = window.__frogel!.grid!.cellBox(row, col)!;
    const scale = canvas.width / rect.width;
    const ctx = canvas.getContext("2d")!;
    const pixels = ctx.getImageData(
      Math.round((cell.x + 5) * scale), Math.round((cell.y + 4) * scale),
      Math.round((cell.width - 10) * scale), Math.round((cell.height - 8) * scale),
    );
    const rgb = pixels.data;
    const middle = Math.floor(pixels.width / 2) * 4;
    const r = rgb[middle]!, g = rgb[middle + 1]!, b = rgb[middle + 2]!;
    const background = Math.min(r, g) > b + 15 ? "yellow" : r > Math.max(g, b) + 15 ? "red" : "normal";
    // 背景より赤みの強い文字の画素があるか。色コードの微調整には依存しない。
    let redText = false;
    for (let i = 0; i < rgb.length; i += 4) {
      if (rgb[i]! - Math.max(rgb[i + 1]!, rgb[i + 2]!) > r - Math.max(g, b) + 35) redText = true;
    }
    return { background, redText };
  }, { row, col });
}

test("診断を開いただけでは色を付けず、重複の件数を押した列だけ黄色にして解除で戻す", async ({ page }) => {
  const saveStatus = page.getByTestId("save-status");
  const stateBefore = await saveStatus.getAttribute("data-status");
  const backgrounds = async () => Promise.all([0, 1, 2].map(async col => (await cellPaint(page, 1, col)).background));
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("5 行を調べました。");
  await dialog(page).getByRole("button", { name: "閉じる" }).last().click();
  await expect(dialog(page)).toBeHidden();
  expect(await backgrounds()).toEqual(["normal", "normal", "normal"]);
  expect(await saveStatus.getAttribute("data-status")).toBe(stateBefore);
  expect(await cellText(page, 2, 0)).toBe("B ");

  await openCheck(page);
  await rowOf(page, "コード").getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
  // 同じ行にある支店の重複と金額の空欄は対象外。
  await expect.poll(backgrounds).toEqual(["yellow", "normal", "normal"]);
  await expect.poll(() => cellPaint(page, 0, 0)).toMatchObject({ background: "yellow" });
  await page.getByTestId("filter-clear-all").click();
  await expect(size(page)).toHaveText("5行 × 3列");
  await expect.poll(backgrounds).toEqual(["normal", "normal", "normal"]);
});

test("重複の件数で絞り込んだ後に編集すると、古い強調が残らない", async ({ page }) => {
  await openCheck(page);
  await rowOf(page, "コード").getByRole("button", { name: /重複する値/ }).click();
  await expect.poll(() => cellPaint(page, 0, 0)).toMatchObject({ background: "yellow" });
  await clickCell(page, 0, 2);
  await page.keyboard.type("123");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 2)).toBe("123");
  await expect.poll(() => cellPaint(page, 0, 0)).toMatchObject({ background: "normal" });
});

test("数式エラーの件数を押すと計算列だけ赤い背景と赤字になる", async ({ page }) => {
  await clickCell(page, 0, 2);
  await startFormulaColumn(page);
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("IF(ISBLANK([金額]), 0, 1 / ([金額] - 100))");
  await input.press("ControlOrMeta+Enter");
  await expect(indicator(page)).toHaveAttribute("data-state", "error");
  await openCheck(page);
  await dialog(page).getByRole("button", { name: /数式エラー/ }).click();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellPaint(page, 0, 3)).toEqual({ background: "red", redText: true });
  expect((await cellPaint(page, 0, 2)).background).toBe("normal");
});

test("入力規則違反の件数を押すと対象列だけ赤い背景と赤字になる", async ({ page }) => {
  const rect = await page.evaluate(() => window.__frogel!.grid!.headerScreenRect(0)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  await page.getByRole("menuitem", { name: "入力規則…" }).click();
  const rule = page.getByRole("dialog", { name: "入力規則" });
  await rule.getByRole("textbox", { name: "正規表現" }).fill("[AB] *");
  await expect(rule).toContainText("入力規則違反が1件あります。");
  await rule.getByRole("button", { name: "適用" }).click();
  await expect(indicator(page)).toHaveAttribute("data-state", "error");
  await openCheck(page);
  await rowOf(page, "コード").getByRole("button", { name: /入力規則違反/ }).click();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellText(page, 0, 0)).toBe("C");
  await expect.poll(() => cellPaint(page, 0, 0)).toEqual({ background: "red", redText: true });
  expect((await cellPaint(page, 0, 1)).background).toBe("normal");
});

test("絞り込んだ行に該当する値がなければ、調べた行数と結果を伝え、件数欄をすべて空にする", async ({ page }) => {
  await expect(indicator(page)).toHaveAttribute("data-state", "warning");
  // コードが C の行だけを残し、空欄・不可視文字・重複があるほかの行を隠す。
  const { x, y } = await cellCenter(page, 4, 0);
  await page.mouse.click(x, y, { button: "right" });
  await page.getByRole("menuitem", { name: "この値で絞り込む" }).click();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect(indicator(page)).toHaveAttribute("data-state", "normal");
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText(
    /^絞り込み中なので、見えている 1 行だけを調べました。\s*該当する値はありません。$/,
  );
  for (const name of ["コード", "支店", "金額"]) {
    expect(await cellsOf(page, name)).toEqual([name, "", "", "", ""]);
  }
  await expect(dialog(page).getByRole("table").getByRole("button")).toHaveCount(0);
});

test("不可視文字の件数を押すと、末尾の空白を保持したまま該当行だけを表示する", async ({ page }) => {
  await openCheck(page);
  const hint = "TRIM関数で文字列の両端から削除される空白・タブ・改行などを検出します。";
  const heading = dialog(page).getByRole("columnheader", { name: "不可視文字" });
  await heading.hover();
  await expect(heading).toHaveAttribute("title", hint);
  const edgeSpace = rowOf(page, "コード").getByRole("button", { name: /不可視文字の 1 行を見る/ });
  await expect(edgeSpace).toHaveText("1");
  await expect(edgeSpace).toHaveAttribute("title", hint);
  await edgeSpace.click();
  await expect.poll(() => cellPaint(page, 0, 0)).toMatchObject({ background: "yellow" });
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellText(page, 0, 0)).toBe("B ");
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(page.getByTestId("filter-kind").locator("option:checked")).toHaveText("不可視文字");
  await expect(page.getByTestId("filter-kind")).toHaveAttribute("title", hint);
});

test("空の件数を押すと、空のセルがある行に絞り込む。絞り込み中に開くと見えている行だけを数え、その列の数は押せない", async ({ page }) => {
  await openCheck(page);
  await rowOf(page, "金額").getByRole("button", { name: /空/ }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellPaint(page, 0, 2)).toMatchObject({ background: "yellow" });

  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("絞り込み中なので、見えている 1 行だけを調べました。");
  expect(await cellsOf(page, "金額")).toEqual(["金額", "1", "", "", ""]);
  await rowOf(page, "金額").getByRole("button", { name: /空/ }).click();
  await expect(dialog(page).getByTestId("data-check-reason")).toHaveText("「金額」は絞り込み中です。この列の条件を消してから押してください");
  await expect(dialog(page)).toBeVisible();
  await expect(size(page)).toContainText("1 / 5行を表示");
});

test("「重複する値」は、ほかの列の絞り込みを通った行の中で比べ、窓の数と行の数が合う", async ({ page }) => {
  // 金額の「重複する値」で 300 の2行に絞ってから、ほかの列を数える
  await openCheck(page);
  await rowOf(page, "金額").getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("絞り込み中なので、見えている 2 行だけを調べました。");
  // 見えているのは "B " と B の2行。前後の空白を区別するので、同じ値ではない
  expect(await cellsOf(page, "コード")).toEqual(["コード", "", "1削除", "", ""]);
  expect(await cellsOf(page, "支店")).toEqual(["支店", "", "", "2", ""]);
  await rowOf(page, "支店").getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
});

test("読み取り専用のテーブルでも使え、窓を閉じても表は変わらない", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /コード/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await openCheck(page);
  await expect(dialog(page).getByTestId("data-check-status")).toHaveText("5 行を調べました。");
  await expect(dialog(page).getByRole("button", { name: /不可視文字を削除/ })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "閉じる" }).last().click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toHaveText("5行 × 3列");
});

test("「操作を探す」からも開ける", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("重複");
  await expect(page.getByRole("option", { name: /健康診断/ })).toBeVisible();
  await page.getByRole("option", { name: /健康診断/ }).click();
  await expect(dialog(page)).toBeVisible();
});

test("長い空白を削除すると列が縮み、元に戻すと幅も戻る", async ({ page }) => {
  const width = () => page.evaluate(() => window.__frogel!.grid!.cellBox(0, 0)!.width);
  const initial = await width();
  await clickCell(page, 2, 0);
  await page.keyboard.type("B" + " ".repeat(40));
  await page.keyboard.press("Enter");
  await expect.poll(width).toBeGreaterThan(initial);
  const wide = await width();
  await openCheck(page);
  await rowOf(page, "コード").getByRole("button", { name: /不可視文字を削除/ }).click();
  await expect.poll(width).toBe(initial);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(width).toBe(wide);
});
