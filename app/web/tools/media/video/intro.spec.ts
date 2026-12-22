// 紹介ページに載せる紹介動画（日本語の画面と英語の画面。2分半ほど）。npm run docs:video で撮り直す。
// 問い合わせの一覧（小さな CSV）を開き、Bluut ならではの機能を順に見せる：
// ① 列ごとの型 ② 数式 ③ 定数 ④ 集計 ⑤ グループ化 ⑥ 右パネルのセルの値 ⑦ URL のデコード ⑧ 列の移動 ⑨ 行と列の入れ替え。字幕を重ねる。
// 録画は Playwright の動画で、マウスの指先は映らないので、ページの上に丸い印を重ねて動きを見せる。
// 撮れた動画は test-results/video/ に置き、tools/media/video/build.ts が頭の待ち時間を切って ../../site/videos/intro-ja.mp4・intro-en.mp4 にする
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseFileToOpen, csv, openApp, waitForGridDrawn } from "../../../tests/e2e/helpers";
import { ja } from "../../../src/shared/i18n/messages/ja";
import en from "../../../src/shared/i18n/messages/en";
import { CREDIT, NARRATION, type NarrationKey } from "./narration";

const OUT = "test-results/video";

/** 動画と同じデータで操作を試せるよう、配布用のサンプルを直接使う。 */
const DATA = {
  ja: { name: "問い合わせ", file: "22_問い合わせ対応.csv", exclude: ["鈴木", "田中"], kind: "質問" },
  en: { name: "Inquiries", file: "23_English_inquiries.csv", exclude: ["Ben", "Chloe"], kind: "Question" },
} as const;

/** 数式・定数で使う名前 */
const NAMES = {
  ja: { cost: "費用", rate: "時給", minutes: "時間（分）" },
  en: { cost: "Cost", rate: "HourlyRate", minutes: "Minutes" },
} as const;

const CAPTIONS = {
  ja: NARRATION,
  en: {
    title: "Calculate support costs with Bluut",
    autoFit: "When you open a CSV, Bluut sizes each column to fit its heading and values.",
    autoFitBenefit: "This leaves less empty space and keeps more of each value in view.",
    types: "① Every column has a type",
    typeIcons: "The icon left of the name shows the type. Click it to change the type",
    typeNumber: "“Minutes” is a number column. Type “30 min” into it and…",
    typeStop: "It won’t go in — you’re told why.\nText that looks like a number can’t sneak in and break your totals",
    formula: "② Add a Cost column",
    formulaHow: "Double-click the header to name the column. Choose Formula from the type menu and use [Minutes].",
    formulaDone: "Every row is calculated at once. Add rows and there’s nothing to copy down",
    constant: "③ Constants",
    constantHow: "Keep fixed values such as an hourly rate under “Constants”, with a name",
    constantUse: "In a formula, write {HourlyRate}",
    constantChange: "Change the value and every formula that uses it is recalculated",
    summary: "④ Totals",
    summaryHow: "In the totals row under the table, pick a sum, an average and more for each column",
    summaryFilter: "Filter by owner to see only Alice’s inquiries",
    summaryResult: "The three visible rows add up to 3,900",
    repeats: "⑤ Group",
    repeatsHow: "Right-click a column to hide values that repeat the row above",
    repeatsMore: "Groups are easy to see. Unlike merged cells, every row keeps its value",
    repeatsSelect: "Select a cell to see the hidden name.",
    activeBands: "On the View tab, turn on Highlight row and column to track the selected cell.",
    panel: "⑥ Read long text in the right panel",
    panelRead: "Open the right panel. The field grows to fit the text and preserves line breaks.",
    panelEdit: "Add a note in the field and press ⌘Enter on Mac.",
    decode: "⑦ Decode URLs",
    decodeBefore: "URLs with non-English text often turn into %E3%83%98… and can’t be read",
    decodeAfter: "Right-click → “Decode” makes them readable again (and Undo brings them back)",
    move: "⑧ Move columns",
    moveHow: "Select a column and drag its header to change the order",
    transpose: "⑨ Swap rows and columns",
    transposeHow: "Swap rows and columns to read each record vertically in a read-only view",
    transposeNote: "Only the view changes, not the data. Click again to switch back",
    save: "Save in Bluut format to keep your formulas and constants",
    end: "Free. Nothing to install — just open it in your browser",
  },
} as const;

/** 字幕とマウスの印を、ページの上に重ねる（アプリの外の飾り。style は CSSOM で付けるので CSP に触れない） */
async function addOverlay(page: Page) {
  await page.addInitScript(() => {
    const ready = () => {
      const cursor = document.createElement("div");
      Object.assign(cursor.style, {
        position: "fixed", left: "0", top: "0", width: "22px", height: "22px", margin: "-11px 0 0 -11px", borderRadius: "50%",
        background: "rgba(220, 38, 38, 0.35)", border: "2px solid rgba(220, 38, 38, 0.9)", zIndex: "2147483647", pointerEvents: "none",
        transition: "transform 0.12s", display: "none",
      });
      const caption = document.createElement("div");
      Object.assign(caption.style, {
        position: "fixed", left: "50%", bottom: "40px", transform: "translateX(-50%)", width: "max-content", maxWidth: "1180px", padding: "14px 28px", borderRadius: "12px",
        background: "rgba(17, 24, 39, 0.88)", color: "#fff", font: "600 26px/1.45 system-ui, -apple-system, 'Hiragino Sans', sans-serif",
        textAlign: "center", zIndex: "2147483646", pointerEvents: "none", opacity: "0", transition: "opacity 0.3s", whiteSpace: "pre-line",
      });
      // 最後の場面：白い地の真ん中にアプリのアイコンと名前、その下に一言。一番下に小さくナレーションのクレジット
      const ending = document.createElement("div");
      Object.assign(ending.style, {
        position: "fixed", inset: "0", background: "#ffffff", zIndex: "2147483647", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center", gap: "18px", opacity: "0", transition: "opacity 0.8s", pointerEvents: "none",
        font: "600 26px/1.45 system-ui, -apple-system, 'Hiragino Sans', sans-serif", color: "#2b2b2b",
      });
      const icon = document.createElement("img");
      icon.src = new URL("icon.svg", document.baseURI).href;
      Object.assign(icon.style, { width: "200px", height: "200px" });
      const name = document.createElement("div");
      name.textContent = "Bluut";
      Object.assign(name.style, { fontSize: "72px", fontWeight: "700", color: "#082fd1", letterSpacing: "0.01em" });
      const tagline = document.createElement("div");
      Object.assign(tagline.style, { fontSize: "28px", fontWeight: "500", color: "#5f6368" });
      const credit = document.createElement("div");
      Object.assign(credit.style, { position: "absolute", bottom: "32px", fontSize: "18px", fontWeight: "400", color: "#80868b" });
      ending.append(icon, name, tagline, credit);
      document.body.append(cursor, caption, ending);
      addEventListener("mousemove", (e) => {
        cursor.style.display = "block";
        cursor.style.left = `${e.clientX}px`;
        cursor.style.top = `${e.clientY}px`;
      }, true);
      addEventListener("mousedown", () => (cursor.style.transform = "scale(0.7)"), true);
      addEventListener("mouseup", () => (cursor.style.transform = ""), true);
      (window as unknown as { __caption: (text: string, big?: boolean, high?: boolean) => void }).__caption = (text, big = false, high = false) => {
        caption.style.opacity = text === "" ? "0" : "1";
        if (text === "") return;
        caption.textContent = text;
        caption.style.fontSize = big ? "38px" : "26px";
        caption.style.top = high ? "16px" : "auto";
        caption.style.bottom = high ? "auto" : big ? "290px" : "40px";
      };
      (window as unknown as { __ending: (text: string, creditText: string) => void }).__ending = (text, creditText) => {
        tagline.textContent = text;
        credit.textContent = creditText;
        caption.style.opacity = "0";
        cursor.style.display = "none";
        ending.style.opacity = "1";
      };
    };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready);
    else ready();
  });
}

/** 字幕を出す。big は章の題（画面の真ん中に大きく）、high は集計行やセルの値を隠さないよう画面上部に出す */
const caption = (page: Page, text: string, big = false, high = false) =>
  page.evaluate(([t, b, h]) => (window as unknown as { __caption: (text: string, big?: boolean, high?: boolean) => void }).__caption(t as string, b as boolean, h as boolean), [text, big, high] as const);

/** 印をなめらかに動かす（Playwright のマウスは今の位置から steps 回に分けて動く） */
const moveTo = (page: Page, x: number, y: number, steps = 25) => page.mouse.move(x, y, { steps });
const click = async (page: Page) => {
  await page.mouse.down();
  await page.mouse.up();
};

test("紹介動画", async ({ page }, info) => {
  const lang = info.project.name as "ja" | "en";
  const t = lang === "ja" ? ja : en;
  const c = CAPTIONS[lang];
  const d = DATA[lang];
  const n = NAMES[lang];
  const pause = (ms: number) => page.waitForTimeout(ms);
  const started = Date.now();

  await addOverlay(page);
  await openApp(page);
  const grid = page.locator('[role="grid"]');
  await expect(grid).toBeVisible();

  // CSV を開いたときの自動調整をそのまま見せる。撮影用に列幅を変更しない。
  const text = readFileSync(`../../site/samples/csv/${d.file}`, "utf8");
  await chooseFileToOpen(page, csv(`${d.name}.csv`, text));
  await expect(page.getByTestId("book-name")).toHaveText(d.name);
  await waitForGridDrawn(page);
  const box = (await grid.boundingBox())!;
  const cellBox = (row: number, col: number) => page.evaluate(([r, c]) => window.__bluut!.grid!.cellBox(r!, c!), [row, col]);
  await page.mouse.move(640, 600);
  await pause(400);
  // ここから使う
  const begin = (Date.now() - started) / 1000;

  /** セルの中心（画面の位置） */
  const center = async (row: number, col: number) => {
    const b = (await cellBox(row, col))!;
    return { x: box.x + b.x + b.width / 2, y: box.y + b.y + b.height / 2 };
  };
  const clickCell = async (row: number, col: number) => {
    const p = await center(row, col);
    await moveTo(page, p.x, p.y);
    await click(page);
  };
  const clickLocator = async (locator: Locator) => {
    // パネルの中でスクロールして隠れている欄は、見えるところまで動かしてから押す（隠れたまま押すと、その位置のほかのボタンを押してしまう）
    await locator.scrollIntoViewIfNeeded({ timeout: 10_000 });
    const b = (await locator.boundingBox({ timeout: 10_000 }))!;
    await moveTo(page, b.x + b.width / 2, b.y + b.height / 2);
    await pause(200);
    await click(page);
  };
  /** 右パネルが開いていれば、矢印で畳む（「×」はなくした。ディスカッション #109） */
  const closeSidePanels = async () => {
    const button = page.getByRole("button", { name: t.app.panelCollapse, exact: true });
    if (await button.isVisible()) await clickLocator(button);
  };
  // ナレーション（日本語版だけ）：tools/media/video/build.ts が VOICEVOX で作った音声の長さ。字幕を出した時刻を cues に残し、build.ts が声を重ねる
  const voicePath = "test-results/voice/durations.json";
  const voice: Partial<Record<NarrationKey, number>> = lang === "ja" && existsSync(voicePath) ? JSON.parse(readFileSync(voicePath, "utf8")) : {};
  const cues: { key: NarrationKey; t: number }[] = [];
  let speechEnd = 0;
  /** 読み上げている声が終わるまで待つ（声が終わる前に字幕を変えない） */
  const waitSpeech = async () => {
    const left = speechEnd - Date.now();
    if (left > 0) await pause(left + 250);
  };
  /** 字幕を出し、ナレーションがあれば読み上げを始める。big・high は caption と同じ */
  const show = async (key: NarrationKey, big = false, high = false) => {
    await waitSpeech();
    await caption(page, c[key], big, high);
    const seconds = voice[key];
    if (seconds) {
      cues.push({ key, t: (Date.now() - started) / 1000 });
      speechEnd = Date.now() + seconds * 1000;
    }
  };
  /** 字幕を消す（読み上げが終わってから） */
  const hide = async () => {
    await waitSpeech();
    await caption(page, "");
  };
  /** 章の題（大きな字幕） */
  const chapter = async (key: NarrationKey) => {
    await show(key, true);
    await pause(1750);
    await hide();
    await pause(300);
  };

  // 題名
  await show("title", true);
  if (process.env.POSTER_ONLY === "1") {
    await page.screenshot({ path: `../../site/videos/intro-${lang}.jpg`, quality: 94, animations: "disabled" });
    return;
  }
  await pause(3200);
  await hide();
  await pause(300);

  // 短い担当名と、より幅のある日付を順に示す。
  await show("autoFit");
  for (const col of [1, 0]) {
    const cell = await center(0, col);
    await moveTo(page, cell.x, cell.y);
    await pause(1200);
  }
  await show("autoFitBenefit");
  await moveTo(page, 640, 550);
  await pause(3000);
  await hide();

  // ① 列ごとの型
  await chapter("types");
  await show("typeIcons");
  for (const col of [0, 1, 3]) {
    const icon = (await page.evaluate((c) => window.__bluut!.grid!.typeIconBox(c), col))!;
    await moveTo(page, box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
    await pause(500);
  }
  await click(page);
  await expect(page.getByTestId("type-menu")).toBeVisible();
  await pause(1550);
  await page.keyboard.press("Escape");
  await pause(400);
  await show("typeNumber");
  await clickCell(1, 3);
  await pause(600);
  await page.keyboard.type(lang === "ja" ? "30分" : "30 min", { delay: 160 });
  await pause(500);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await show("typeStop");
  await pause(4200);
  await page.keyboard.press("Escape");
  await pause(300);
  await page.keyboard.press("Escape");
  await hide();
  await pause(400);

  // ② 数式：時間（分）の右に計算列を足し、列の名前で書く
  const chooseColumnAction = async (col: number, name: string) => {
    const head = (await cellBox(0, col))!;
    await moveTo(page, box.x + head.x + head.width / 3, box.y + 20);
    await pause(500);
    await page.mouse.click(box.x + head.x + head.width / 3, box.y + 20, { button: "right" });
    const item = page.getByRole("menu", { name: t.app.columnMenu }).getByRole("menuitem", { name });
    await expect(item).toBeVisible();
    await pause(600);
    await clickLocator(item);
  };

  await chapter("formula");
  await show("formulaHow");
  await clickCell(0, 3);
  await chooseColumnAction(3, t.app.insertColumnRight);
  await pause(300);
  // 列ヘッダーで新しい列に名前を付け、型のメニューから数式を選ぶ。
  const added = await page.evaluate(() => window.__bluut!.grid!.headerScreenRect(4)!);
  const x = (added.left + added.right) / 2;
  const y = added.bottom - 14;
  await moveTo(page, x, y);
  await page.mouse.dblclick(x, y);
  const nameBox = page.getByRole("textbox", { name: t.app.renameColumn, exact: true });
  await nameBox.selectText();
  await page.keyboard.type(n.cost, { delay: 120 });
  await page.keyboard.press("Enter");
  await expect(nameBox).toBeHidden();
  const typeIcon = (await page.evaluate(() => window.__bluut!.grid!.typeIconBox(4)))!;
  await moveTo(page, box.x + typeIcon.x + typeIcon.width / 2, box.y + typeIcon.y + typeIcon.height / 2);
  await click(page);
  await clickLocator(page.getByTestId("type-menu").getByRole("radio", { name: t.types.formula, exact: true }));
  const formula = page.getByRole("textbox", { name: t.columnPanel.formula });
  await expect(formula).toBeFocused();
  await formula.fill("");
  await formula.pressSequentially(`[${n.minutes}] / 60 * 3000`, { delay: 110 });
  await pause(700);
  await formula.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellText(0, 4))).toBe("750");
  await show("formulaDone");
  await pause(3600);
  await hide();
  await pause(300);

  // ③ 定数：時給を定数にして、数式の 3000 を {時給} に替える。値を変えると計算し直す
  await chapter("constant");
  await show("constantHow");
  await clickLocator(page.getByRole("button", { name: t.app.newConstant, exact: true }));
  const constantField = (name: string) => page.getByTestId("constant-panel").locator(`[data-field=${name}]`);
  await expect(constantField("name")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(n.rate, { delay: 120 });
  await page.keyboard.press("Enter");
  await clickLocator(constantField("value"));
  await constantField("value").pressSequentially("3000", { delay: 120 });
  await constantField("value").press("Enter");
  await expect(page.locator(".constant-item", { hasText: n.rate })).toContainText("3000");
  await pause(1200);
  await show("constantUse");
  // 「費用」の列ヘッダーを押して列の設定を開き、数式を書き直す
  const costHead = (await cellBox(0, 4))!;
  await moveTo(page, box.x + costHead.x + 40, box.y + 36);
  await click(page);
  await expect(formula).toBeVisible();
  await clickLocator(formula);
  await formula.fill("");
  await formula.pressSequentially(`[${n.minutes}] / 60 * {${n.rate.slice(0, 2)}`, { delay: 110 });
  await expect(page.locator(".formula-suggestion", { hasText: `{${n.rate}}` })).toBeVisible();
  await pause(700);
  await formula.press("Enter");
  await expect(formula).toHaveValue(`[${n.minutes}] / 60 * {${n.rate}}`);
  await pause(600);
  await formula.press("ControlOrMeta+Enter");
  await pause(1200);
  await show("constantChange");
  await clickLocator(page.locator(".constant-item", { hasText: n.rate }));
  await clickLocator(constantField("value"));
  await constantField("value").selectText();
  await constantField("value").pressSequentially("3600", { delay: 140 });
  await constantField("value").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellText(0, 4))).toBe("900");
  await pause(3000);
  // パネルを閉じても編集対象は残るため、先に定数の設定から戻る。
  await clickLocator(page.getByRole("button", { name: t.constant.back, exact: true }));
  await expect(page.getByTestId("text-panel-input")).toBeVisible();
  await closeSidePanels();
  await hide();
  await pause(300);

  // ④ 集計：費用の合計と時間の平均。担当で絞り込むと、見えている行だけを集計し直す
  await chapter("summary");
  await show("summaryHow", false, true);
  const summaryMenu = page.getByRole("menu", { name: t.app.summaryMenu });
  for (const [col, kind] of [[4, t.schema.summary.sum], [3, t.schema.summary.average]] as const) {
    const rect = (await page.evaluate((c) => window.__bluut!.grid!.summaryScreenRect(c), col))!;
    await moveTo(page, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
    await pause(300);
    await click(page);
    await expect(summaryMenu).toBeVisible();
    await pause(800);
    await clickLocator(summaryMenu.getByRole("menuitemradio", { name: kind }).first());
    await expect.poll(() => page.evaluate((c) => window.__bluut!.grid!.summaryCell(c), col)).not.toBeNull();
    await pause(1000);
  }
  await show("summaryFilter", false, true);
  // 担当の列のセルを選ぶと、見出しに絞り込みのボタンが出る
  await clickCell(0, 1);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.headerButtonBox(1, "filter"))).not.toBeNull();
  const funnel = (await page.evaluate(() => window.__bluut!.grid!.headerButtonBox(1, "filter")))!;
  await moveTo(page, box.x + funnel.x + funnel.width / 2, box.y + funnel.y + funnel.height / 2, 15);
  await pause(300);
  await click(page);
  const popover = page.getByTestId("filter-popover");
  await expect(popover).toBeVisible();
  await pause(600);
  for (const owner of d.exclude) {
    await clickLocator(popover.getByRole("checkbox", { name: new RegExp(owner) }));
    await pause(300);
  }
  await clickLocator(page.getByTestId("filter-apply"));
  await expect(popover).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.summaryCell(4)?.text.replaceAll(",", ""))).toBe("3900");
  await show("summaryResult", false, true);
  await pause(3600);
  await clickLocator(page.getByTestId("filter-clear-all"));
  await pause(500);
  await hide();
  await pause(300);

  // ⑤ グループ化：担当と日付の列を、見出しの右クリックで切り替える
  await chapter("repeats");
  await show("repeatsHow");
  for (const col of [1, 0]) {
    // 左端の列ヘッダーが隠れないよう、表を左端に戻しておく
    await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 0));
    await waitForGridDrawn(page);
    await chooseColumnAction(col, t.commands.hideRepeats);
    await pause(1400);
    if (col === 1) await show("repeatsMore");
  }
  await pause(650);
  await show("repeatsSelect");
  await clickCell(4, 1);
  await pause(1200);
  await page.keyboard.press("ArrowDown");
  await pause(3000);
  await hide();
  await pause(300);

  // 同じ担当の別の問い合わせを選び、強調が選択セルに追従する様子を見せる。
  await show("activeBands");
  await clickLocator(page.getByRole("tab", { name: t.ribbon.tabs.view }));
  const bands = page.getByRole("banner").getByRole("button", { name: t.ribbon.activeBands, exact: true }).first();
  await clickLocator(bands);
  await expect(bands).toHaveAttribute("aria-pressed", "true");
  await pause(1000);
  await clickCell(4, 3);
  await pause(1300);
  await clickCell(5, 4);
  await pause(1600);
  await hide();

  // ⑥ 本文を選んで右パネルの「セルの値」を広げる
  await closeSidePanels();
  await chapter("panel");
  await show("panelRead", false, true);
  // URL のセルを押し、→ で本文の列へ（表も本文の列まで動く）
  await clickCell(5, 5);
  await pause(400);
  await page.keyboard.press("ArrowRight");
  await clickLocator(page.getByTestId("panel-expand"));
  const panelInput = page.getByTestId("text-panel-input");
  await expect(panelInput).toBeVisible();
  await expect(page.getByTestId("text-panel-toggle")).toHaveAttribute("aria-expanded", "false");
  const body = await page.evaluate(() => window.__bluut!.grid!.cellText(5, 6));
  if (!body) throw new Error("撮影対象の問い合わせ本文がありません");
  await expect(panelInput).toHaveValue(body);
  await pause(4600);
  await show("panelEdit", false, true);
  await clickLocator(panelInput);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(lang === "ja" ? "→ 12/5 に再設定の案内を送った。" : "→ Sent reset steps on 12/5.", { delay: 90 });
  await pause(800);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellText(5, 6))).toContain("12/5");
  await pause(2400);
  await hide();
  await clickLocator(page.getByTestId("panel-collapse"));
  await expect(panelInput).toBeHidden();
  await waitForGridDrawn(page);
  await pause(300);

  // ⑦ URL のデコード：URL の列を選び、右クリックの「デコード」
  await chapter("decode");
  await show("decodeBefore");
  // 本文を編集した後は URL 列の左側が隠れるため、列全体を表示してから範囲を選ぶ。
  await page.evaluate(() => {
    const grid = window.__bluut!.grid!;
    const url = grid.cellBox(0, 5)!;
    grid.scrollTo(grid.scrollPosition.x + url.x - 120, 0);
  });
  await waitForGridDrawn(page);
  const first = await center(0, 5);
  const lastRow = 8; // サンプルの9件目
  const last = await center(lastRow, 5);
  await moveTo(page, first.x, first.y);
  await pause(600);
  await page.mouse.down();
  await moveTo(page, last.x, last.y, 30);
  await page.mouse.up();
  await pause(2400);
  await page.mouse.click(last.x, last.y - 60, { button: "right" });
  const item = page.getByRole("menu", { name: t.app.cellMenu }).getByRole("menuitem", { name: t.commands.decode });
  await expect(item).toBeVisible();
  await pause(600);
  await clickLocator(item);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellText(0, 5))).not.toContain("%");
  await show("decodeAfter");
  await pause(4200);
  await hide();
  await pause(300);

  // ⑧ 列の移動：種類の列を選び、見出しをつかんで左端へ
  await chapter("move");
  await show("moveHow");
  await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 0));
  await waitForGridDrawn(page);
  const kindHead = (await cellBox(0, 2))!;
  const grab = { x: box.x + kindHead.x + 36, y: box.y + 36 };
  await moveTo(page, grab.x, grab.y);
  await pause(300);
  await page.evaluate((last) => window.__bluut!.grid!.select({ anchor: { row: 0, col: 2 }, focus: { row: last, col: 2 } }), lastRow);
  await pause(1000);
  const dateHead = (await cellBox(0, 0))!;
  await page.mouse.down();
  await moveTo(page, box.x + dateHead.x + 20, grab.y, 40);
  await pause(400);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.cellText(0, 0))).toBe(d.kind);
  await pause(3200);
  await hide();
  await pause(300);

  // ⑨ 行と列の入れ替え
  await chapter("transpose");
  await show("transposeHow");
  await clickLocator(page.getByRole("tab", { name: t.ribbon.tabs.view }));
  const transpose = page.getByRole("banner").getByRole("button", { name: t.ribbon.transpose, exact: true }).first();
  await clickLocator(transpose);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.isTransposed)).toBe(true);
  // 左端（1件目）から見せる
  await page.evaluate(() => window.__bluut!.grid!.scrollTo(0, 0));
  await waitForGridDrawn(page);
  await pause(3000);
  await show("transposeNote");
  await pause(2200);
  await clickLocator(transpose);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.isTransposed)).toBe(false);
  await pause(2000);

  await hide();
  await clickLocator(page.getByRole("tab", { name: t.ribbon.tabs.file }));
  await show("save");
  await pause(3200);
  await hide();

  // 終わり：白い地にアイコンと名前で締める（ナレーションのクレジットは日本語版だけ。VOICEVOX の利用規約の条件）
  await waitSpeech();
  await page.evaluate(([text, credit]) => (window as unknown as { __ending: (text: string, credit: string) => void }).__ending(text!, credit!), [c.end, lang === "ja" ? `ナレーション：${CREDIT}` : ""]);
  if (voice.end) {
    cues.push({ key: "end", t: (Date.now() - started) / 1000 });
    speechEnd = Date.now() + voice.end * 1000;
  }
  await pause(4500);
  await waitSpeech();
  await pause(500);

  const end = (Date.now() - started) / 1000;
  if (lang === "ja") expect(cues.map(({ key }) => key)).toEqual(Object.keys(NARRATION));
  const video = page.video()!;
  await page.close();
  mkdirSync(OUT, { recursive: true });
  await video.saveAs(`${OUT}/intro-${lang}.webm`);
  writeFileSync(`${OUT}/intro-${lang}.json`, JSON.stringify({ begin, end, cues }));
});
