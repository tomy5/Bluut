import { expect, test, type Page } from "../fixtures";
import { cellText, columnText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../helpers";

// 支店（文字）・金額（数値）・メモ（文字）
const SALES = "支店,金額,メモ\n東京,1200,Tokyo\n大阪,300,\n東京,1200.5,東京駅\n名古屋,800,ＴＯＫＹＯ行き\n";
const W = [120, 120, 160];

/** 選んでいるセル */
const selected = (page: Page) => page.evaluate(() => window.__frogel!.grid!.selection.anchor);

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("⌘F で探すと、件数を出して今のセルから先のいちばん近いセルを選ぶ。Enter・Shift+Enter で次・前へ、Esc で閉じる", async ({ page }) => {
  await clickCell(page, 1, 0, W);
  await page.keyboard.press("ControlOrMeta+f");
  const input = page.getByTestId("find-input");
  await expect(input).toBeFocused();
  await input.fill("東京");
  // (0,0) (2,0) (2,2) のうち、選んでいた 2行目より先の (2,0)
  await expect(page.getByTestId("find-count")).toHaveText("2 / 3件");
  expect(await selected(page)).toEqual({ row: 2, col: 0 });
  await input.press("Enter");
  await expect(page.getByTestId("find-count")).toHaveText("3 / 3件");
  expect(await selected(page)).toEqual({ row: 2, col: 2 });
  // 最後の次は先頭へ回る
  await input.press("Enter");
  await expect(page.getByTestId("find-count")).toHaveText("1 / 3件");
  await input.press("Shift+Enter");
  await expect(page.getByTestId("find-count")).toHaveText("3 / 3件");
  // 打ち込んでいるあいだも、入力欄から離れない
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(page.getByTestId("find-bar")).toHaveCount(0);
});

test("大文字・小文字と全角・半角は区別しない。数値は表示の形（1,200）でも探せ、見つからなければ探し方を出す", async ({ page }) => {
  await (await ribbonButton(page, "検索")).click();
  const input = page.getByTestId("find-input");
  await input.fill("tokyo");
  await expect(page.getByTestId("find-count")).toHaveText("1 / 2件");
  await input.fill("¥1,200");
  await expect(page.getByTestId("find-count")).toHaveText(/ \/ 2件$/);
  await input.fill("1.200");
  await expect(page.getByTestId("find-count")).toHaveText("見つかりません");
  await expect(page.locator(".find-hint")).toContainText("数値は 1200");
  // 矢印のボタンの説明は、2つのキーを1つの括弧にまとめる
  await expect(page.getByRole("button", { name: "前を検索" })).toHaveAttribute("title", /^前を検索（Shift\+Enter・(⇧⌘G|Shift\+F3)）$/);
  await input.fill("1200");
  // 選んでいるセル（「Tokyo」の (0,2)）から先のいちばん近い (2,1)
  await expect(page.getByTestId("find-count")).toHaveText("2 / 2件");
});

test("一致方法を変えると同じ語を再検索し、後方一致だけを置き換え、閉じても方法を保つ", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+f");
  const mode = page.getByTestId("find-match-mode");
  const count = page.getByTestId("find-count");
  await expect(mode).toHaveAccessibleName("一致方法");
  await expect(mode).toHaveValue("contains");
  await expect(mode.locator("option")).toHaveText(["部分一致", "前方一致", "後方一致", "完全一致"]);
  await page.getByTestId("find-input").fill("京");
  await expect(count).toHaveText(/ 3件$/);
  await mode.selectOption("prefix");
  await expect(count).toHaveText("見つかりません");
  await mode.selectOption("suffix");
  await expect(count).toHaveText(/ 2件$/);
  await mode.selectOption("exact");
  await expect(count).toHaveText("見つかりません");
  await mode.selectOption("suffix");
  await expect(count).toHaveText(/ 2件$/);
  await page.getByTestId("replace-input").fill("都");
  await page.getByTestId("replace-all").click();
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["東都", "大阪", "東都", "名古屋"]);
  expect(await cellText(page, 2, 2)).toBe("東京駅");
  await page.getByTestId("find-input").press("Escape");
  await expect(mode).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+f");
  await expect(mode).toHaveValue("suffix");
});

for (const [mode, hits, expected] of [
  ["contains", 5, ["[京]", "[口]", "[京]駅", "駅[京]", "駅[京]駅"]],
  ["prefix", 3, ["[京]", "[口]", "[京]駅", "駅東京", "駅東京駅"]],
  ["suffix", 3, ["[京]", "[口]", "東京駅", "駅[京]", "駅東京駅"]],
  ["exact", 2, ["[京]", "[口]", "東京駅", "駅東京", "駅東京駅"]],
] as const) {
  test(`正規表現Workerで同じ語の一致方法を切り替え、${mode} に該当する箇所だけ置換する`, async ({ page }) => {
    await importCsv(page, csv("案内.csv", "案内,番号\n東京,1\n東口,2\n東京駅,3\n駅東京,4\n駅東京駅,5\n"));
    await waitForGridDrawn(page);
    await page.keyboard.press("ControlOrMeta+Alt+f");
    await page.getByTestId("find-regex").click();
    const method = page.getByTestId("find-match-mode");
    const count = page.getByTestId("find-count");
    await method.selectOption(mode === "exact" ? "prefix" : "exact");
    await page.getByTestId("find-input").fill("東(.)");
    await expect(count).toHaveText(mode === "exact" ? / 3件$/ : / 2件$/);
    await method.selectOption(mode);
    await expect(count).toHaveText(new RegExp(` ${hits}件$`));
    await page.getByTestId("replace-input").fill("[$1]");
    await page.getByTestId("replace-all").click();
    await expect.poll(() => columnText(page, 0, 5)).toEqual(expected);
  });
}

test("正規表現のゼロ幅一致では絵文字を分断せず、後方一致でセルの末尾だけに挿入する", async ({ page }) => {
  await importCsv(page, csv("文字.csv", "先頭,末尾\n😀a,a😀\n"));
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("find-regex").click();
  const mode = page.getByTestId("find-match-mode");
  await page.getByTestId("find-input").fill("(?!$)(?!.)");
  await expect(page.getByTestId("find-count")).toHaveText("見つかりません");
  await page.getByTestId("find-input").fill("(?:)");
  await expect(page.getByTestId("find-count")).toHaveText(/ 2件$/);
  await mode.selectOption("exact");
  await expect(page.getByTestId("find-count")).toHaveText("見つかりません");
  await mode.selectOption("suffix");
  await expect(page.getByTestId("find-count")).toHaveText(/ 2件$/);
  await page.getByTestId("replace-input").fill("X");
  await page.getByTestId("replace-all").click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("😀aX");
  expect(await cellText(page, 0, 1)).toBe("a😀X");
});

test("正規表現：書き間違いと、計算が爆発する形は理由を出して探さない", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+f");
  const input = page.getByTestId("find-input");
  await page.getByTestId("find-regex").click();
  await input.fill("^\\d{3}$");
  await expect(page.getByTestId("find-count")).toHaveText("1 / 2件");
  await input.fill("(東京");
  await expect(page.getByTestId("find-problem")).toContainText("正規表現の書き方に誤りがあります");
  await input.fill("(.+)+");
  await expect(page.getByTestId("find-problem")).toContainText("繰り返しの中にまた繰り返し");
  await input.fill("東京$");
  await expect(page.getByTestId("find-problem")).toHaveCount(0);
  // 選んでいるセル（「300」の 2行目）から先のいちばん近い (2,0)
  await expect(page.getByTestId("find-count")).toHaveText("2 / 2件");
});

test("置換：今のセルを置き換えて次へ。すべて置換は 1 回の元に戻すで全部戻る。型に合わないセルは置換しない", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Alt+f");
  const replace = page.getByTestId("replace-input");
  await expect(replace).toBeFocused();
  await page.getByTestId("find-input").fill("東京");
  await expect(page.getByTestId("find-count")).toHaveText("1 / 3件");
  await replace.fill("札幌");
  await replace.press("Enter");
  await expect(page.getByTestId("notice")).toHaveText("1セルを置換しました");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["札幌", "大阪", "東京", "名古屋"]);
  // 置き換えたセルの次の見つけたセルへ移る
  await expect(page.getByTestId("find-count")).toHaveText("1 / 2件");
  expect(await selected(page)).toEqual({ row: 2, col: 0 });

  await page.getByTestId("replace-all").click();
  await expect(page.getByTestId("notice")).toHaveText("2セルを置換しました");
  await expect.poll(() => columnText(page, 2, 4)).toEqual(["Tokyo", "", "札幌駅", "ＴＯＫＹＯ行き"]);
  await expect(page.getByTestId("find-count")).toHaveText("見つかりません");
  await page.getByTestId("find-input").press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：すべて置換");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["札幌", "大阪", "東京", "名古屋"]);

  // 数値の列を文字に置き換えようとしても、型に合わないので置換しない
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("find-input").fill("1200");
  await page.getByTestId("replace-input").fill("千二百");
  await page.getByTestId("replace-all").click();
  await expect(page.getByTestId("error")).toContainText("2セルは型に合わないため置換しませんでした");
  await expect.poll(() => columnText(page, 1, 4)).toEqual(["1200.0", "300.0", "1200.5", "800.0"]);
});

test("探す文字を打った直後（結果が届く前）は、置換のボタンを押せない。Ctrl+Enter は結果を待ってから置き換える", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Alt+f");
  const replace = page.getByTestId("replace-input");
  await replace.fill("札幌");
  await page.getByTestId("find-input").fill("大阪");
  // 古い結果で件数を確かめないよう、今の結果が届くまで押せない
  await expect(page.getByTestId("replace-all")).toBeDisabled();
  await expect(page.getByTestId("replace-one")).toBeDisabled();
  await expect(page.getByTestId("find-count")).toHaveText("1 / 1件");
  await expect(page.getByTestId("replace-all")).toBeEnabled();
  // 打った直後に Ctrl+Enter を押しても、結果を待ってから置き換える
  await page.getByTestId("find-input").fill("名古屋");
  await replace.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("notice")).toHaveText("1セルを置換しました");
  await expect.poll(() => columnText(page, 0, 4)).toEqual(["東京", "大阪", "東京", "札幌"]);
});

test("置換のショートカットを2回押すと、置換の段を閉じて検索欄に戻る。もう一度押すとまた開く", async ({ page }) => {
  const replace = page.getByTestId("replace-input");
  // 表から押すと、検索の欄と置換の段を開く
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await expect(replace).toBeFocused();
  // 2回目：置換の段だけを閉じ、検索の欄は残す
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await expect(replace).toBeHidden();
  await expect(page.getByTestId("find-input")).toBeFocused();
  await expect(page.getByTestId("find-bar")).toBeVisible();
  // 3回目：また開く
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await expect(replace).toBeFocused();
  // 表にフォーカスを戻してから押しても、開いていれば閉じる
  await page.getByTestId("cell-editor").focus();
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await expect(replace).toBeHidden();
  await expect(page.getByTestId("find-input")).toBeFocused();
});

test("正規表現の置換で $1 を使い、括弧の中の文字を残す", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("find-regex").click();
  await page.getByTestId("find-input").fill("^(.+)駅$");
  await page.getByTestId("replace-input").fill("$1 station");
  await page.getByTestId("replace-all").click();
  await expect.poll(() => cellText(page, 2, 2)).toBe("東京 station");
});

test("重い正規表現は時間で打ち切って理由を出す。そのあいだも表の入力は止まらない", async ({ page }) => {
  // (a|aa)*c は、a が長く続いて c がない文字で計算が爆発する（形だけでは見分けられないもの）
  await importCsv(page, csv("重い.csv", `メモ,数\n${"a".repeat(60)},1\n`));
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("find-regex").click();
  await page.getByTestId("find-input").fill("(a|aa)*c");
  // 探しているあいだも、セルに入力できる
  await clickCell(page, 0, 1, [160, 120]);
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1), { timeout: 3000 }).toBe("5");
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByTestId("find-problem")).toContainText("時間がかかりすぎるため、途中で止めました", { timeout: 10_000 });
});
