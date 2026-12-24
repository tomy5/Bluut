import { expect, test, type Page } from "../fixtures";
import { chooseFileToOpen, clickCell, cellText, csv, downloadAs, importCsv, openApp, openColumnMenu, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "../helpers";

// 列の右端のダブルクリックや「操作を探す」などで、列名とすべての行の値に合わせて列幅を調整する。広すぎる列は 600px で止める
const LONG = "とても長い説明の文です。".repeat(20);
const DATA = `記号,説明,数\nA,${LONG},1\nB,短い,22\n`;

const widthOf = (page: Page, col: number) => page.evaluate((c) => window.__bluut!.grid!.cellBox(0, c)!.width, col);

const header = (page: Page, col: number) => page.evaluate((c) => window.__bluut!.grid!.headerScreenRect(c)!, col);

/** 自動調整後の幅を手動で変え、再度「幅を合わせる」ときに変化を確かめる */
async function resize(page: Page, col: number, width: number) {
  const { left, right, bottom } = await header(page, col);
  await page.mouse.move(right, bottom - 14);
  await page.mouse.down();
  await page.mouse.move(left + width, bottom - 14, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => widthOf(page, col)).toBe(width);
}

async function dblclickEdge(page: Page, col: number) {
  const { right, bottom } = await header(page, col);
  await page.mouse.dblclick(right, bottom - 14);
}

// 左右のパネルと600pxの列を同時に表示し、列の右端をドラッグできるようにする。
test.use({ viewport: { width: 1600, height: 800 } });

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("説明.csv", DATA));
  await waitForGridDrawn(page);
});

test("CSV は開いた時点で列幅が調整され、手動で変えた後も右端のダブルクリックで同じ幅に戻る", async ({ page }) => {
  const short = await widthOf(page, 0);
  expect(short).toBeLessThan(120);
  expect(short).toBeGreaterThanOrEqual(48);
  expect(await widthOf(page, 1)).toBe(600);
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();
  await resize(page, 0, 160);
  await resize(page, 1, 160);
  await dblclickEdge(page, 0);
  await expect.poll(() => widthOf(page, 0)).toBe(short);
  expect(await widthOf(page, 1)).toBe(160);
  await dblclickEdge(page, 1);
  await expect.poll(() => widthOf(page, 1)).toBe(600);
  await expect(page.getByRole("textbox", { name: "列名の変更" })).toHaveCount(0);
});

test("400pxを超える説明文も、600pxに満たなければ値の幅に合わせる", async ({ page }) => {
  const text = "配送の前に担当者に連絡し、到着予定時刻をお伝えください。受付は正面です。";
  await importCsv(page, csv("配送.csv", "説明\n" + text + "\n"));
  await waitForGridDrawn(page);
  const width = await widthOf(page, 0);
  expect(width).toBeGreaterThan(400);
  expect(width).toBeLessThan(600);
  await resize(page, 0, 160);
  await dblclickEdge(page, 0);
  await expect.poll(() => widthOf(page, 0)).toBe(width);
});

test("TSV は値より長い列名にも合わせ、Bluut 形式で保存した手動の列幅は開き直しても変えない", async ({ page }) => {
  const name = "申し込みを受け付けた年月日";
  await importCsv(page, csv("受付.tsv", `日付\t${name}\nA\tA\n`));
  await waitForGridDrawn(page);
  expect(await widthOf(page, 1)).toBeGreaterThanOrEqual(name.length * 13);
  expect(await widthOf(page, 0)).toBeLessThan(120);
  await resize(page, 0, 240);
  await resize(page, 1, 100);
  const saved = await saveBook(page);
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  expect(await widthOf(page, 0)).toBe(240);
  expect(await widthOf(page, 1)).toBe(100);
});

test("Excel を開くと元の幅にかかわらず列名と値に合わせる", async ({ page }, testInfo) => {
  await resize(page, 1, 160);
  const path = testInfo.outputPath("列幅.xlsx");
  await (await downloadAs(page, "Excel")).saveAs(path);
  await openApp(page);
  await chooseFileToOpen(page, path);
  await expect(page.getByTestId("book-name")).toHaveText("列幅");
  await waitForGridDrawn(page);
  expect(await widthOf(page, 0)).toBeLessThan(120);
  expect(await widthOf(page, 1)).toBe(600);
});

test("列を丸ごと選んでいるときは、選んだ列をそれぞれ合わせる", async ({ page }) => {
  await resize(page, 0, 160);
  await resize(page, 1, 160);
  const center = async (col: number) => {
    const { left, right, bottom } = await header(page, col);
    return { x: (left + right) / 2, y: bottom - 14 };
  };
  const a = await center(0);
  await page.mouse.click(a.x, a.y);
  const b = await center(1);
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x, b.y);
  await page.keyboard.up("Shift");
  await dblclickEdge(page, 0);
  await expect.poll(() => widthOf(page, 1)).toBe(600);
  expect(await widthOf(page, 0)).toBeLessThan(120);
});

test("「操作を探す」で列幅を調整すると、列を丸ごと選んでいなければ、すべての列を合わせる。離れた行の値も入る", async ({ page }) => {
  const rows = Array.from({ length: 3000 }, (_, i) => `A,${i === 2800 ? "離れた行にある、少し長い値" : "短い"}`);
  await importCsv(page, csv("離れた行.csv", `記号,説明\n${rows.join("\n")}\n`));
  await waitForGridDrawn(page);
  const fitted = await widthOf(page, 1);
  expect(fitted).toBeGreaterThanOrEqual(169 + 20);
  expect(fitted).toBeLessThan(220);
  await resize(page, 0, 160);
  await resize(page, 1, 120);
  await page.evaluate(() => window.__bluut!.grid!.select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("幅を値にあわせる");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notice")).toHaveText("2列の幅を値にあわせました");
  expect(await widthOf(page, 0)).toBeLessThan(120);
  expect(await widthOf(page, 1)).toBe(fitted);
});

test("列見出しの右クリックで列幅を調整すると、列を丸ごと選んでいれば、その列だけを合わせる", async ({ page }) => {
  await resize(page, 0, 160);
  await resize(page, 1, 160);
  const before = await widthOf(page, 0);
  await page.evaluate(() => window.__bluut!.grid!.select({ anchor: { row: 0, col: 1 }, focus: { row: 1, col: 1 } }));
  const menu = await openColumnMenu(page, 1);
  await menu.getByRole("menuitem", { name: "幅を値にあわせる" }).click();
  await expect.poll(() => widthOf(page, 1)).toBe(600);
  expect(await widthOf(page, 0)).toBe(before);
});

test("リボンから外しても登録済みのクイックアクセスから幅を合わせられる", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("bluut.quickAccess", JSON.stringify(["fitColumns"])));
  await openApp(page);
  await importCsv(page, csv("説明.csv", DATA));
  await waitForGridDrawn(page);
  await resize(page, 1, 160);
  await page.getByRole("tab", { name: "表示", exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "メニュー", exact: true }).getByRole("button", { name: "幅を合わせる" })).toHaveCount(0);
  const quick = page.getByRole("toolbar", { name: "クイックアクセスツールバー" });
  await quick.getByRole("button", { name: "幅を合わせる" }).click();
  await expect.poll(() => widthOf(page, 1)).toBe(600);
});

test("行が多い表では、時間がかかることを先に伝える。やめれば幅は変わらない", async ({ page }) => {
  await importCsv(page, csv("多い.csv", `記号,数\n${"A,1\n".repeat(1_000_000)}`));
  await waitForGridDrawn(page);
  await resize(page, 0, 200);
  const before = await widthOf(page, 0);
  await page.keyboard.press("ControlOrMeta+Alt+Digit7");
  const dialog = page.getByRole("dialog", { name: "列の幅を値にあわせますか？" });
  await expect(dialog).toContainText("この表は1,000,000行あります。2列のすべての行の値を調べるので、時間がかかることがあります。");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await widthOf(page, 0)).toBe(before);
  // 2列目の計測だけを保留し、1列目が測れた時点で確実にキャンセルする。
  await page.evaluate(() => {
    let requests = 0;
    Worker.prototype.postMessage = new Proxy(Worker.prototype.postMessage, {
      apply(post, worker, args) {
        if (args[0]?.type === "widestTexts" && ++requests === 2) {
          Worker.prototype.postMessage = post;
          window.addEventListener("resumeMeasure", () => Reflect.apply(post, worker, args), { once: true });
          return;
        }
        return Reflect.apply(post, worker, args);
      },
    });
  });
  await page.keyboard.press("ControlOrMeta+Alt+Digit7");
  await dialog.getByRole("button", { name: "幅を合わせる" }).click();
  const loading = page.locator(".loading");
  await expect(loading).toContainText("50%");
  await loading.locator("button").click();
  await page.evaluate(() => window.dispatchEvent(new Event("resumeMeasure")));
  await expect(loading).toHaveCount(0);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  expect(await widthOf(page, 0)).toBe(before);

  await page.keyboard.press("ControlOrMeta+Alt+Digit7");
  await dialog.getByRole("button", { name: "幅を合わせる" }).click();
  await expect(page.getByTestId("notice")).toHaveText("2列の幅を値にあわせました");
  expect(await widthOf(page, 0)).toBeLessThan(before);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
});

test("値や見出しを変えると幅が伸び縮みする。手で決めた幅は再度合わせるまで保つ", async ({ page }) => {
  const original = await widthOf(page, 0);
  const edit = async (text: string) => {
    await clickCell(page, 0, 0);
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect.poll(() => cellText(page, 0, 0)).toBe(text);
  };
  const rename = async (name: string) => {
    const { left, right, bottom } = await header(page, 0);
    await page.mouse.dblclick((left + right) / 2, bottom - 14);
    const input = page.getByRole("textbox", { name: "列名の変更" });
    await input.fill(name);
    await input.press("Enter");
    await expect(input).toBeHidden();
  };
  await edit("A".repeat(100));
  await expect.poll(() => widthOf(page, 0)).toBe(600);
  await edit("B");
  await expect.poll(() => widthOf(page, 0)).toBe(original);
  await rename("変更後の長い見出し");
  await expect.poll(() => widthOf(page, 0)).toBeGreaterThan(original);
  await rename("記号");
  await expect.poll(() => widthOf(page, 0)).toBe(original);

  await resize(page, 0, 180);
  await edit("C".repeat(100));
  expect(await widthOf(page, 0)).toBe(180);
  await dblclickEdge(page, 0);
  await expect.poll(() => widthOf(page, 0)).toBe(600);
  await edit("D");
  await expect.poll(() => widthOf(page, 0)).toBe(original);
  await (await ribbonButton(page, "元に戻す")).click();
  await expect.poll(() => widthOf(page, 0)).toBe(600);
});
