import { expect, test, type Page } from "../fixtures";
import { CHECK_HEIGHT, COLUMN_NUMBER_Y, cellCenter, cellText, clickCell, csv, importCsv, openApp, openFileSettings, ribbonButton, startFormulaColumn, waitForGridDrawn } from "../helpers";

// 印を押すと、その列で見えている行のうち、該当する項目だけが並ぶ。
const DATA = 'コード,支店,金額\nA,東京,100\nA,大阪,\n"B ",東京,300\nB,東京,300\nC,大阪,200\n';

const menu = (page: Page) => page.getByTestId("data-check-menu");
const size = (page: Page) => page.getByTestId("table-size");

async function openCheck(page: Page, column = "コード") {
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyH");
  await expect(menu(page)).toHaveAccessibleName("健康診断：" + column);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("コード.csv", DATA));
  await waitForGridDrawn(page);
});

// 列番号の上の診断行で、背景と区別できる赤・オレンジ・黄の画素を探す。
function headerDots(page: Page, count: number) {
  return page.getByRole("grid").evaluate((element, { count, height }) => {
    const canvas = element as HTMLCanvasElement;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const ctx = canvas.getContext("2d")!;
    return Array.from({ length: count }, (_, col) => {
      const cell = window.__bluut!.grid!.cellBox(0, col)!;
      const pixels = ctx.getImageData(cell.x * scale, 0, cell.width * scale, height * scale).data;
      let red = 0, orange = 0, yellow = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
        if (r - g > g - b && g > b + 60) orange++;
        else if (r > b + 70 && g > b + 70) yellow++;
        else if (r > Math.max(g, b) + 70 && Math.abs(g - b) < 25) red++;
      }
      return red > 3 ? "red" : orange > 3 ? "orange" : yellow > 3 ? "yellow" : null;
    });
  }, { count, height: CHECK_HEIGHT });
}

const optionalDot = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true });

async function showOptionalDots(page: Page) {
  await openFileSettings(page, "健康診断");
  await optionalDot(page, "重複する値").click();
  await optionalDot(page, "空のセル").click();
  await page.keyboard.press("Escape");
}

const issueTitles = {
  details: "健康診断",
  duplicate: "重複する値があります",
  blank: "空のセルがあります",
  invisible: "文字の前後に空白・タブ・改行などがあります",
  formula: "この列に数式エラーがあります",
  invalid: "入力規則に合わない値があります",
};

async function hoverIssue(page: Page, col: number, issue: keyof typeof issueTitles, offset = 0) {
  const grid = page.getByRole("grid");
  await expect.poll(async () => {
    // 数式を確定すると列幅が変わることがあるので、現在の位置を使う。
    const rect = await page.evaluate(c => window.__bluut!.grid!.headerScreenRect(c)!, col);
    await page.mouse.move((rect.left + rect.right) / 2 + offset, rect.top + CHECK_HEIGHT / 2);
    return grid.getAttribute("title");
  }).toBe(issueTitles[issue]);
}

async function clickIssue(page: Page, col: number, issue: keyof typeof issueTitles, offset = 0) {
  await hoverIssue(page, col, issue, offset);
  await page.mouse.down();
  await page.mouse.up();
  await expect(menu(page)).toBeVisible();
}

test("初期状態では重複と空欄の点を隠し、診断行から両方の件数を確認できる", async ({ page }) => {
  await hoverIssue(page, 0, "invisible");
  await clickIssue(page, 2, "details");
  await expect(menu(page)).toHaveAccessibleName("健康診断：金額");
  await expect(menu(page).getByRole("button", { name: /重複する値/ })).toHaveText(/重複する値\s*2/);
  await expect(menu(page).getByRole("button", { name: /空/ })).toHaveText(/空\s*1/);
});

test("重複と空欄の印は独立して切り替わり、再起動して別の表を開いても設定が残る", async ({ page }) => {
  const duplicate = optionalDot(page, "重複する値");
  const blank = optionalDot(page, "空のセル");
  const state = await page.getByTestId("save-status").getAttribute("data-status");
  await openFileSettings(page, "健康診断");
  await expect(duplicate).not.toBeChecked();
  await expect(blank).not.toBeChecked();
  await duplicate.click();
  await expect(duplicate).toBeChecked();
  await expect(blank).not.toBeChecked();
  await page.keyboard.press("Escape");
  await hoverIssue(page, 2, "duplicate");

  await openFileSettings(page, "健康診断");
  await blank.click();
  await expect(duplicate).toBeChecked();
  await expect(blank).toBeChecked();
  await duplicate.click();
  await page.keyboard.press("Escape");
  await hoverIssue(page, 2, "blank");
  await hoverIssue(page, 0, "invisible");
  expect(await page.getByTestId("save-status").getAttribute("data-status")).toBe(state);

  await openApp(page);
  await importCsv(page, csv("別の表.csv", "名前,個数\nA,3\nB,\nC,3\n"));
  await waitForGridDrawn(page);
  await hoverIssue(page, 1, "blank");
  await openFileSettings(page, "健康診断");
  await expect(duplicate).not.toBeChecked();
  await expect(blank).toBeChecked();
  await blank.click();
  await page.keyboard.press("Escape");
  await hoverIssue(page, 1, "details");
});

test("列番号の上の専用行で、複数の点を列の中央に並べて個別に説明する", async ({ page }) => {
  await showOptionalDots(page);
  await expect(page.getByTestId("data-check-indicator")).toHaveCount(0);
  await hoverIssue(page, 2, "duplicate", -8);
  await hoverIssue(page, 2, "blank", 8);
  await expect.poll(() => headerDots(page, 3)).toEqual(["yellow", null, null]);
  await hoverIssue(page, 0, "invisible", 8);
  const rect = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(0)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  await page.getByRole("menuitem", { name: "入力規則…" }).click();
  const rule = page.getByRole("dialog", { name: "入力規則" });
  await rule.getByRole("textbox", { name: "正規表現" }).fill("^[A-Z]$");
  await rule.getByRole("button", { name: "適用" }).click();
  await expect.poll(() => headerDots(page, 3)).toEqual(["orange", null, null]);
  await hoverIssue(page, 0, "invalid");
  await hoverIssue(page, 0, "invisible", 16);
});

test("明暗どちらでも重複は青、空欄はグレーで区別できる", async ({ page }) => {
  await showOptionalDots(page);
  for (const colorScheme of ["light", "dark"] as const) {
    if (colorScheme === "dark") await page.getByRole("switch", { name: "テーマ" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    await hoverIssue(page, 2, "duplicate", -8);
    await hoverIssue(page, 2, "blank", 8);
    await expect.poll(() => page.getByRole("grid").evaluate((element, height) => {
      const canvas = element as HTMLCanvasElement;
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      const cell = window.__bluut!.grid!.cellBox(0, 2)!;
      return [-8, 8].map(offset => {
        const x = cell.x + cell.width / 2 + offset;
        const [r, g, b] = canvas.getContext("2d")!.getImageData(x * scale, height / 2 * scale, 1, 1).data;
        if (b! > g! + 30 && g! > r! + 30) return "blue";
        if (Math.abs(b! - r!) < 25 && g! > 70 && g! < 210) return "gray";
        return "other";
      });
    }, CHECK_HEIGHT)).toEqual(["blue", "gray"]);
  }
});

test("点の真下の列番号を押すと、診断を開かず列全体を選ぶ", async ({ page }) => {
  await showOptionalDots(page);
  await hoverIssue(page, 1, "duplicate");
  const rect = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(1)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.top + COLUMN_NUMBER_Y);
  await expect(menu(page)).toBeHidden();
  await expect(page.getByRole("grid")).not.toHaveAttribute("title", issueTitles.duplicate);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.selection)).toEqual({
    axis: "column", anchor: { row: 0, col: 1 }, focus: { row: 4, col: 1 },
  });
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
  await clickIssue(page, 0, "invisible");
  await menu(page).getByRole("button", { name: /不可視文字を削除/ }).click();
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => cellText(page, 2, 0)).toBe("B");
  await expect.poll(() => headerDots(page, 3)).toEqual([null, null, null]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 2, 0)).toBe("B ");
  await expect.poll(() => headerDots(page, 3)).toEqual(["yellow", null, null]);
});

// 編集直後の表示を確認するため、両方の検査要求を送信直前で止める。
async function pauseChecks(page: Page) {
  await page.evaluate(() => {
    const original = Worker.prototype.postMessage;
    const pending: Array<() => void> = [];
    Worker.prototype.postMessage = new Proxy(original, {
      apply(post, worker, args) {
        if (args[0]?.type === "dataCheckStatus" || args[0]?.type === "duplicateColumns") {
          pending.push(() => Reflect.apply(post, worker, args));
          document.body.dataset.checkPaused = String(pending.length);
          return;
        }
        return Reflect.apply(post, worker, args);
      },
    });
    window.addEventListener("resumeCheck", () => {
      Worker.prototype.postMessage = original;
      for (const send of pending) send();
    }, { once: true });
  });
}

async function waitForChecks(page: Page) {
  await expect(page.locator("body")).toHaveAttribute("data-check-paused", "2");
}

for (const edit of ["セル編集", "貼り付け"]) {
  test(edit + "の再検査中も別の列の不可視文字と重複の点を残す", async ({ page }) => {
    await showOptionalDots(page);
    await hoverIssue(page, 0, "invisible", 8);
    await hoverIssue(page, 2, "duplicate", -8);
    await pauseChecks(page);
    await clickCell(page, 0, 2);
    if (edit === "セル編集") {
      await page.keyboard.type("101");
      await page.keyboard.press("Enter");
    } else {
      await page.evaluate(() => window.__bluut!.grid!.pasteText("101\n102"));
    }
    await expect.poll(() => cellText(page, 0, 2)).toBe("101");
    await waitForChecks(page);
    await hoverIssue(page, 0, "duplicate", -8);
    await hoverIssue(page, 0, "invisible", 8);
    await hoverIssue(page, 1, "duplicate");
    await page.evaluate(() => window.dispatchEvent(new Event("resumeCheck")));
    await hoverIssue(page, 2, "duplicate", edit === "セル編集" ? -8 : 0);
  });
}

test("編集前の不可視文字の印を再検査中に残さず、元に戻すと再表示する", async ({ page }) => {
  await showOptionalDots(page);
  await hoverIssue(page, 0, "invisible", 8);
  await pauseChecks(page);
  await clickCell(page, 2, 0);
  await page.keyboard.type("B");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 2, 0)).toBe("B");
  await waitForChecks(page);
  await expect.poll(() => headerDots(page, 3)).toEqual([null, null, null]);
  await page.evaluate(() => window.dispatchEvent(new Event("resumeCheck")));
  await hoverIssue(page, 0, "duplicate");
  await page.keyboard.press("ControlOrMeta+z");
  await hoverIssue(page, 0, "invisible", 8);
});

test("計算元の値を直すと数式エラーの印だけ消え、別の列の不可視文字の印は残る", async ({ page }) => {
  await showOptionalDots(page);
  await expect.poll(() => headerDots(page, 3)).toEqual(["yellow", null, null]);
  await clickCell(page, 0, 2);
  await startFormulaColumn(page);
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("IF(ISBLANK([金額]), 0, 1 / ([金額] - 100))");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => headerDots(page, 4)).toEqual(["yellow", null, null, "red"]);
  await hoverIssue(page, 3, "formula", 16);
  await pauseChecks(page);
  await clickCell(page, 0, 2);
  await page.keyboard.type("101");
  await page.keyboard.press("Enter");
  await waitForChecks(page);
  await expect.poll(() => headerDots(page, 4)).toEqual(["yellow", null, null, null]);
  await page.evaluate(() => window.dispatchEvent(new Event("resumeCheck")));
  await hoverIssue(page, 2, "blank", 8);
});

test("行と列を入れ替えた表示では診断を無効化し、元に戻すと状態も復帰する", async ({ page }) => {
  const toggle = await ribbonButton(page, "行と列を入れ替え");
  await toggle.click();
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyH");
  await expect(menu(page)).toBeHidden();
  await toggle.click();
  await expect.poll(() => headerDots(page, 3)).toEqual(["yellow", null, null]);
});

test("印を押した列だけの該当項目が並び、件数を押すとメニューが閉じて絞り込む", async ({ page }) => {
  await showOptionalDots(page);
  await expect(size(page)).toHaveText("5行 × 3列");
  await clickIssue(page, 0, "duplicate", -8);
  await expect(menu(page)).toHaveRole("dialog");
  await expect(menu(page)).toHaveAccessibleName("健康診断：コード");
  await expect(menu(page)).not.toHaveAttribute("aria-modal", "true");
  await expect(menu(page).getByRole("button")).toHaveCount(3);
  await expect(menu(page)).not.toContainText("コード");
  await expect(menu(page).getByRole("button", { name: /不可視文字の 1 行を見る/ })).toHaveText(/不可視文字\s*1/);
  await expect(menu(page).getByRole("button", { name: /重複する値の 2 行を見る/ })).toHaveText(/重複する値\s*2/);
  await expect(menu(page).getByRole("button", { name: /不可視文字を削除/ })).toBeVisible();

  // コードの「重複する値」の 2 を押すと、A の2行に絞り込む
  await menu(page).getByRole("button", { name: /重複する値/ }).click();
  await expect(menu(page)).toBeHidden();
  await expect(size(page)).toContainText("2 / 5行を表示");
});

// 表の実際の背景色を確認する。選択枠と文字を避け、セル上端の内側を読む。
function cellPaint(page: Page, row: number, col: number) {
  return page.getByRole("grid").evaluate((element, { row, col }) => {
    const canvas = element as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const cell = window.__bluut!.grid!.cellBox(row, col)!;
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
  await expect(menu(page).getByRole("button", { name: /重複する値の 2 行を見る/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  expect(await backgrounds()).toEqual(["normal", "normal", "normal"]);
  expect(await saveStatus.getAttribute("data-status")).toBe(stateBefore);
  expect(await cellText(page, 2, 0)).toBe("B ");

  await openCheck(page);
  await menu(page).getByRole("button", { name: /重複する値/ }).click();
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
  await menu(page).getByRole("button", { name: /重複する値/ }).click();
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
  await clickIssue(page, 3, "formula");
  await menu(page).getByRole("button", { name: /数式エラー/ }).click();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellPaint(page, 0, 3)).toEqual({ background: "red", redText: true });
  expect((await cellPaint(page, 0, 2)).background).toBe("normal");
});

test("入力規則違反の件数を押すと対象列だけ赤い背景と赤字になる", async ({ page }) => {
  const rect = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(0)!);
  await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
  await page.getByRole("menuitem", { name: "入力規則…" }).click();
  const rule = page.getByRole("dialog", { name: "入力規則" });
  await rule.getByRole("textbox", { name: "正規表現" }).fill("[AB] *");
  await expect(rule).toContainText("入力規則違反が1件あります。");
  await rule.getByRole("button", { name: "適用" }).click();
  await clickIssue(page, 0, "invalid", -8);
  await menu(page).getByRole("button", { name: /入力規則違反/ }).click();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellText(page, 0, 0)).toBe("C");
  await expect.poll(() => cellPaint(page, 0, 0)).toEqual({ background: "red", redText: true });
  expect((await cellPaint(page, 0, 1)).background).toBe("normal");
});

test("絞り込んだ行に該当する値がなければ、調べた行数と結果を伝え、操作を表示しない", async ({ page }) => {
  await expect.poll(() => headerDots(page, 3)).toEqual(["yellow", null, null]);
  // コードが C の行だけを残し、空欄・不可視文字・重複があるほかの行を隠す。
  const { x, y } = await cellCenter(page, 4, 0);
  await page.mouse.click(x, y, { button: "right" });
  await page.getByRole("menuitem", { name: "この値で絞り込む" }).click();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => headerDots(page, 3)).toEqual([null, null, null]);
  await openCheck(page);
  await expect(menu(page).getByTestId("data-check-status")).toHaveText(
    /^絞り込み中なので、見えている 1 行だけを調べました\s*該当する値はありません$/,
  );
  await expect(menu(page).getByRole("button")).toHaveCount(0);
});

test("不可視文字の件数を押すと、末尾の空白を保持したまま該当行だけを表示する", async ({ page }) => {
  await openCheck(page);
  const hint = "TRIM関数で文字列の両端から削除される空白・タブ・改行などを検出します";
  const edgeSpace = menu(page).getByRole("button", { name: /不可視文字の 1 行を見る/ });
  await expect(edgeSpace).toHaveText(/不可視文字\s*1/);
  await expect(edgeSpace).toHaveAttribute("title", hint);
  await edgeSpace.click();
  await expect.poll(() => cellPaint(page, 0, 0)).toMatchObject({ background: "yellow" });
  await expect(menu(page)).toBeHidden();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellText(page, 0, 0)).toBe("B ");
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(page.getByTestId("filter-kind").locator("option:checked")).toHaveText("不可視文字");
  await expect(page.getByTestId("filter-kind")).toHaveAttribute("title", hint);
});

test("空の件数を押すと、空のセルがある行に絞り込む。絞り込み中に開くと見えている行だけを数え、その列の数は押せない", async ({ page }) => {
  await showOptionalDots(page);
  await clickIssue(page, 2, "blank", 8);
  await expect(menu(page)).toHaveAccessibleName("健康診断：金額");
  await expect(menu(page).getByRole("button", { name: /重複する値/ })).toHaveText(/重複する値\s*2/);
  await menu(page).getByRole("button", { name: /空/ }).click();
  await expect(menu(page)).toBeHidden();
  await expect(size(page)).toContainText("1 / 5行を表示");
  await expect.poll(() => cellPaint(page, 0, 2)).toMatchObject({ background: "yellow" });

  await clickIssue(page, 2, "blank", 8);
  await expect(menu(page).getByTestId("data-check-status")).toHaveText("絞り込み中なので、見えている 1 行だけを調べました");
  await expect(menu(page).getByRole("button")).toHaveText([/空\s*1/]);
  await menu(page).getByRole("button", { name: /空/ }).click();
  await expect(menu(page).getByTestId("data-check-reason")).toHaveText("「金額」は絞り込み中です。この列の条件を消してから押してください");
  await expect(menu(page)).toBeVisible();
  await expect(size(page)).toContainText("1 / 5行を表示");
});

test("複数の値がそれぞれ重複し、全行に該当するときは全件と表示する", async ({ page }) => {
  await showOptionalDots(page);
  await clickIssue(page, 1, "duplicate");
  await expect(menu(page).getByRole("button", { name: /重複する値/ })).toHaveText(/重複する値\s*全件/);
});

test("空欄以外がすべて重複しても件数を表示する", async ({ page }) => {
  await importCsv(page, csv("空欄.csv", "コード,番号\nA,1\nA,2\n,3\n"));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  await openCheck(page);
  await expect(menu(page).getByRole("button", { name: /重複する値/ })).toHaveText(/重複する値\s*2/);
});

test("「重複する値」は、ほかの列の絞り込みを通った行の中で比べ、メニューの件数と行の数が合う", async ({ page }) => {
  await showOptionalDots(page);
  // 金額の「重複する値」で 300 の2行に絞ってから、ほかの列を数える
  await clickCell(page, 0, 2);
  await openCheck(page, "金額");
  await menu(page).getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
  await clickCell(page, 0, 0);
  await openCheck(page);
  await expect(menu(page).getByTestId("data-check-status")).toHaveText("絞り込み中なので、見えている 2 行だけを調べました");
  // 見えているのは "B " と B の2行。前後の空白を区別するので、同じ値ではない
  await expect(menu(page).getByRole("button", { name: /不可視文字の 1 行を見る/ })).toBeVisible();
  await expect(menu(page).getByRole("button", { name: /重複する値/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await clickIssue(page, 1, "duplicate");
  await expect(menu(page)).toHaveAccessibleName("健康診断：支店");
  await expect(menu(page).getByRole("button")).toHaveText([/重複する値\s*表示中の全件/]);
  await menu(page).getByRole("button", { name: /重複する値/ }).click();
  await expect(size(page)).toContainText("2 / 5行を表示");
});

test("読み取り専用のテーブルでも使え、メニューの外を押して閉じても表は変わらない", async ({ page }) => {
  await page.getByRole("navigation", { name: "テーブル" }).getByRole("button", { name: /コード/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await openCheck(page);
  await expect(menu(page).getByRole("button", { name: /重複する値の 2 行を見る/ })).toBeVisible();
  await expect(menu(page).getByRole("button", { name: /不可視文字を削除/ })).toHaveCount(0);
  await page.mouse.click(5, 5);
  await expect(menu(page)).toBeHidden();
  await expect(size(page)).toHaveText("5行 × 3列");
});

test("「操作を探す」からも開ける", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("重複");
  await expect(page.getByRole("option", { name: /健康診断/ })).toBeVisible();
  await page.getByRole("option", { name: /健康診断/ }).click();
  await expect(menu(page)).toBeVisible();
});

test("長い空白を削除すると列が縮み、元に戻すと幅も戻る", async ({ page }) => {
  const width = () => page.evaluate(() => window.__bluut!.grid!.cellBox(0, 0)!.width);
  const initial = await width();
  await clickCell(page, 2, 0);
  await page.keyboard.type("B" + " ".repeat(40));
  await page.keyboard.press("Enter");
  await expect.poll(width).toBeGreaterThan(initial);
  const wide = await width();
  await openCheck(page);
  await menu(page).getByRole("button", { name: /不可視文字を削除/ }).click();
  await expect.poll(width).toBe(initial);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(width).toBe(wide);
});
