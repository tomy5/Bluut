import type { EngineCommand } from "../../../src/shared/protocol";
import { expect, test, type Page } from "../fixtures";
import { clickCell, columnText, csv, importCsv, openApp, waitForGridDrawn } from "../helpers";

type SearchGate = { release: null | (() => void); writes: string[] };

// アプリが Worker の受信処理を登録する前に、指定した検索の最終応答だけを保留する。
async function holdSearch(page: Page) {
  await page.addInitScript(() => {
    const state: SearchGate = { release: null, writes: [] };
    Object.assign(window, { searchGate: state });
    const Original = window.Worker;
    window.Worker = class extends Original {
      private heldId: number | undefined;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event) => {
          if (this.heldId === undefined || event.data.id !== this.heldId || event.data.kind !== "result") return;
          event.stopImmediatePropagation();
          this.heldId = undefined;
          state.release = () => this.dispatchEvent(new MessageEvent("message", { data: event.data }));
        });
      }
      override postMessage(command: EngineCommand, options?: Transferable[] | StructuredSerializeOptions) {
        if (command.type === "replaceCell" || command.type === "replaceAll") state.writes.push(command.type);
        if (!state.release && command.type === "find" && command.query.query === "東京" && command.query.matchMode === "contains") {
          this.heldId = command.id;
        }
        super.postMessage(command, Array.isArray(options) ? { transfer: options } : options);
      }
    };
  });
  await openApp(page);
  const gate = await page.evaluateHandle(() => (window as typeof window & { searchGate: SearchGate }).searchGate);
  // 選択肢への自動判定を避け、置換先の文字も入力できるテキスト列にする。
  const names = Array.from({ length: 9998 }, (_, i) => "東京駅" + (i + 1));
  await importCsv(page, csv("駅.csv", ["駅", "東京", "東京駅", ...names].join("\n")));
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("replace-input").fill("大阪");
  await page.getByTestId("find-input").fill("駅");
  await expect(page.getByTestId("find-count")).toHaveText(/9,999件$/);
  await page.getByTestId("find-input").fill("東京");
  await expect.poll(() => gate.evaluate(s => !!s.release)).toBe(true);
  await expect(page.getByTestId("replace-all")).toBeDisabled();
  return gate;
}

for (const key of ["Enter", "ControlOrMeta+Enter"]) {
  test(`検索結果を待つ${key}の置換は、一致方法を変更したら中止する`, async ({ page }) => {
    const gate = await holdSearch(page);
    await page.getByTestId("replace-input").press(key);
    // 部分一致なら1万件。後から届く完全一致の1件で古い置換を再開してはいけない。
    await page.getByTestId("find-match-mode").selectOption("exact");
    await expect(page.getByTestId("find-count")).toHaveText("1 / 1件");
    await gate.evaluate(s => s.release!());
    await expect(page.getByRole("button", { name: "置換する", exact: true })).toHaveCount(0);
    expect(await gate.evaluate(s => s.writes)).toEqual([]);
    expect(await columnText(page, 0, 2)).toEqual(["東京", "東京駅"]);
  });
}

test("表示行だけでちょうど1万件の置換例は元の行番号で示す。取りやめてからやり直しても非表示の行は変えない", async ({ page }) => {
  await openApp(page);
  const rows = Array.from({ length: 10_001 }, (_, i) => `${i},東京駅${i}`);
  await importCsv(page, csv("駅.csv", ["番号,駅名", ...rows].join("\n")));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-min").fill("1");
  await page.getByTestId("filter-min").press("Enter");
  await expect.poll(() => columnText(page, 1, 2)).toEqual(["東京駅1", "東京駅2"]);

  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("find-input").fill("東京");
  await page.getByTestId("replace-input").fill("大阪");
  await expect(page.getByTestId("find-count")).toHaveText(/10,000件$/);
  await page.getByTestId("replace-all").click();
  const examples = page.getByTestId("replace-preview").locator("tbody tr");
  await expect(examples).toHaveCount(3);
  await expect(examples.first().locator("th, td")).toHaveText(["2", "駅名", "東京駅1", "大阪駅1"]);
  await expect(examples.last().locator("th, td")).toHaveText(["4", "駅名", "東京駅3", "大阪駅3"]);
  await page.keyboard.press("Escape");
  await expect(examples).toHaveCount(0);
  expect(await columnText(page, 1, 2)).toEqual(["東京駅1", "東京駅2"]);

  await page.getByTestId("replace-input").fill("京都");
  await page.getByTestId("replace-all").click();
  await expect(examples.first().locator("th, td")).toHaveText(["2", "駅名", "東京駅1", "京都駅1"]);
  await page.getByRole("button", { name: "置換する", exact: true }).click();
  await expect.poll(() => columnText(page, 1, 2)).toEqual(["京都駅1", "京都駅2"]);
  await page.getByTestId("find-input").press("Escape");
  await page.getByTestId("filter-clear-all").click();
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["東京駅0", "京都駅1", "京都駅2"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => columnText(page, 1, 3)).toEqual(["東京駅0", "東京駅1", "東京駅2"]);
});

test("1万件の置換確認後に検索条件が変わった場合、承認しても置換しない", async ({ page }) => {
  const gate = await holdSearch(page);
  await page.getByTestId("replace-input").press("ControlOrMeta+Enter");
  await gate.evaluate(s => s.release!());
  await expect(page.getByText(/10,000セルを置換します/)).toBeVisible();
  const confirm = page.getByRole("button", { name: "置換する", exact: true });
  await expect(confirm).toBeVisible();
  // モーダルの背後で検索条件が変わった場合を再現する。
  await page.getByTestId("find-match-mode").evaluate((select: HTMLSelectElement) => {
    select.value = "exact";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.getByTestId("find-count")).toHaveText("1 / 1件");
  if (await confirm.isVisible()) await confirm.click();
  expect(await gate.evaluate(s => s.writes)).toEqual([]);
  expect(await columnText(page, 0, 2)).toEqual(["東京", "東京駅"]);
});

test("検索条件が同じでも、結果待ちに表を編集したら一括置換しない", async ({ page }) => {
  const gate = await holdSearch(page);
  await page.getByTestId("replace-input").press("ControlOrMeta+Enter");
  await clickCell(page, 0, 0);
  await page.keyboard.type("ABC");
  await page.keyboard.press("Enter");
  await expect.poll(() => columnText(page, 0, 2)).toEqual(["ABC", "東京駅"]);
  await expect(page.getByTestId("replace-all")).toBeEnabled();
  await expect(page.getByTestId("find-count")).toHaveText(/9,999件$/);
  await gate.evaluate(s => s.release!());
  expect(await gate.evaluate(s => s.writes)).toEqual([]);
  expect(await columnText(page, 0, 2)).toEqual(["ABC", "東京駅"]);
});

test("一致1万件のうち、型に合わないセルを変更予定に数えない", async ({ page }) => {
  await openApp(page);
  const rows = Array.from({ length: 5_000 }, (_, i) => `100,100枚目-${i}`);
  await importCsv(page, csv("数量.csv", ["個数,備考", ...rows].join("\n")));
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("find-input").fill("100");
  await page.getByTestId("replace-input").fill("百");
  await expect(page.getByTestId("find-count")).toHaveText(/10,000件$/);
  await page.getByTestId("replace-all").click();
  const dialog = page.getByRole("dialog", { name: "すべて置換" });
  await expect(dialog).toContainText("5,000セルを置換します");
  await expect(dialog).toContainText("置換できないセル (5,000)");
  await expect(dialog.locator("tbody tr").first().locator("td")).toHaveText(["1", "備考", "100枚目-0", "百枚目-0"]);
  await page.keyboard.press("Escape");
  expect(await columnText(page, 0, 1)).toEqual(["100"]);
  expect(await columnText(page, 1, 1)).toEqual(["100枚目-0"]);
});
