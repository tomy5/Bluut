import { expect, test } from "../fixtures";
import { SMALL_CSV, cellText, clickCell, csv, dropFile, importCsv, openApp, waitForGridDrawn } from "../helpers";

test("通常の画面では CSV を開いても完了通知や読み込み時間を表示しない", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await importCsv(page, SMALL_CSV);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await expect(page.getByTestId("load-time")).toHaveCount(0);
});

test("「開く」で CSV を選ぶと、型を値から推測して、確かめる画面を出さずに新しいブックとして開く", async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/sales-small$/]);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect(page.getByTestId("notice")).toHaveCount(0);
  // 推測した型は見出しに出る（日付・テキスト・テキスト・数値）
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026-12-01");
  expect(await cellText(page, 0, 3)).toBe("9600");
  await expect(page.getByTestId("load-time")).toBeVisible();
  await waitForGridDrawn(page);
});

test("推測した型に合わない値が後ろの行にあれば、値を消さずにテキストの列にして知らせる。型は利用者が直す", async ({ page }) => {
  await openApp(page);
  // 型は先頭の 1,000 行から推測する。その後ろに数として読めない値を置く
  const rows = Array.from({ length: 1200 }, (_, i) => `品${i + 1},${i === 1100 ? "なし" : i}`).join("\n");
  await importCsv(page, csv("在庫.csv", `品名,数量\n${rows}\n`));
  await expect(page.getByTestId("notice")).toHaveText(
    "数値として読めない値が1件ある「数量」は、値を消さないようテキストの列にしました。型は列名の左のアイコンから変えられます",
  );
  await expect(page.getByTestId("table-size")).toHaveText("1,200行 × 2列");
});

test("年のない日付（12/5）の列は、日付にせずテキストで開いて知らせる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("納品.csv", "品名,納品日\nA,12/5\nB,1/10\n"));
  await expect(page.getByTestId("notice")).toContainText("「納品日」の列には 12/5 のような年のない日付があるため、テキストのまま読みました");
  await expect.poll(() => cellText(page, 0, 1)).toBe("12/5");
});

test("「$」の列は米ドルとして開き、ほかの通貨なら列の設定で変えるよう知らせる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("送料.csv", "品名,送料\nA,$3\nB,$12.50\n"));
  await expect(page.getByTestId("notice")).toContainText("「送料」の列は、米ドル $ として読みました");
  await expect.poll(() => cellText(page, 0, 1)).toBe("$3.00");
});

test("CSV をドラッグ＆ドロップすると、そのファイルを新しいブックとして開く", async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await dropFile(page, csv("顧客.csv", "顧客,地域\nA社,東京\nB社,大阪\n"));
  await expect(page.getByTestId("book-name")).toHaveText("顧客");
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/顧客$/]);
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
});

test("TSV（.tsv）はタブ区切りで開く。.txt でもタブ区切りなら見分ける", async ({ page }) => {
  await openApp(page);
  await importCsv(page, { name: "顧客.tsv", mimeType: "text/tab-separated-values", buffer: Buffer.from("顧客\t住所\tメモ\nA社\t東京\t1,200\nB社\t大阪\ta,b\n") });
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 3列");
  await expect.poll(() => cellText(page, 1, 2)).toBe("a,b");
  expect(await cellText(page, 0, 1)).toBe("東京");

  await importCsv(page, { name: "メモ.txt", mimeType: "text/plain", buffer: Buffer.from("名前\t数\nりんご\t3\n") });
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("3");
});

test("Shift_JIS のCSVも開ける", async ({ page }) => {
  await openApp(page);
  // "名前,値\r\n東京,1\r\n" を Shift_JIS で表したもの
  const sjis = Buffer.from([
    0x96, 0xbc, 0x91, 0x4f, 0x2c, 0x92, 0x6c, 0x0d, 0x0a, 0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x31, 0x0d, 0x0a,
  ]);
  await importCsv(page, { name: "sjis.csv", mimeType: "text/csv", buffer: sjis });
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");
  await expect.poll(() => cellText(page, 0, 0)).toBe("東京");
});

test("壊れたCSVは、行番号付きの日本語のエラーを出し、今のブックのまま", async ({ page }) => {
  await openApp(page);
  await dropFile(page, csv("broken.csv", 'a,b\n1,2\n"3,4\n'));
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("「broken.csv」を開けませんでした。2行目：引用符 \" が閉じられていません");
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await alert.getByRole("button", { name: "閉じる" }).click();
  await expect(alert).toBeHidden();
});

test("CSV・Excel・Bluut 以外のファイルは、ドロップしても開かずにエラーを出す", async ({ page }) => {
  await openApp(page);
  await dropFile(page, { name: "memo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect(page.getByRole("alert")).toContainText(
    "「memo.pdf」は開けません。.bluut・.xlsx・.xls・.csv・.tsv のどれかのファイルを選んでください",
  );
});

test("ホイールとキーボードでスクロールできる", async ({ page }) => {
  await openApp(page);
  const rows = Array.from({ length: 5000 }, (_, i) => `${i + 1},行${i + 1}`).join("\n");
  await importCsv(page, csv("many.csv", `番号,名前\n${rows}\n`));
  await expect(page.getByTestId("table-size")).toHaveText("5,000行 × 2列");
  const grid = page.getByRole("grid", { name: "表" });
  const scrollY = () => page.evaluate(() => window.__bluut!.grid!.scrollPosition.y);

  await grid.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(scrollY).toBe(600);

  // ⌘/Ctrl+↓ で最後の行へ、⌘/Ctrl+↑ で最初の行へ
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await expect.poll(scrollY).toBeGreaterThan(5000 * 28 - 1000);
  await expect.poll(() => page.evaluate(() => window.__bluut!.grid!.selection.anchor.row)).toBe(4999);
  await waitForGridDrawn(page);

  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await expect.poll(scrollY).toBe(0);
});

test("Shift_JIS 推定を知らせ、元のCSVを Windows-1252 で開き直す", async ({ page }) => {
  await openApp(page);
  await importCsv(page, { name: "names.csv", mimeType: "text/csv", buffer: Buffer.from("Name,City\nMuñoz,Málaga\n", "latin1") });
  await expect(page.getByText(/Shift_JIS と推定して開きました/)).toBeVisible();
  await page.getByRole("button", { name: "文字コードを選ぶ" }).click();
  const dialog = page.getByRole("dialog", { name: "文字コードを選ぶ" });
  await expect(dialog.locator("option")).toHaveText(["UTF-8", "Shift_JIS", "Windows-1252", "GBK", "EUC-KR"]);
  await dialog.getByRole("combobox").selectOption("windows-1252");
  await dialog.getByRole("button", { name: "開き直す" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("Muñoz");
  await expect.poll(() => cellText(page, 0, 1)).toBe("Málaga");
  await expect(page.getByText(/Shift_JIS と推定/)).toBeHidden();
});

test("判定不能のCSVは元の表を維持し、誤った文字コードを再選択できる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await dropFile(page, { name: "cafe.csv", mimeType: "text/csv", buffer: Buffer.from("Name\nCafé\n", "latin1") });
  const dialog = page.getByRole("dialog", { name: "文字コードを選ぶ" });
  await expect(dialog).toBeVisible();
  expect(await cellText(page, 0, 3)).toBe("9600");
  await dialog.getByRole("combobox").selectOption("utf-8");
  await dialog.getByRole("button", { name: "開き直す" }).click();
  await expect(dialog).toContainText("UTF-8");
  await dialog.getByRole("combobox").selectOption("windows-1252");
  await dialog.getByRole("button", { name: "開き直す" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("Café");
});

test("文字コードを変えて開き直す前に変更の破棄を確認する", async ({ page }) => {
  await openApp(page);
  await importCsv(page, { name: "city.csv", mimeType: "text/csv", buffer: Buffer.from("City\nMálaga\n", "latin1") });
  await clickCell(page, 0, 0, [120]);
  await page.keyboard.type("Paris");
  await page.keyboard.press("Enter");
  const reopen = async () => {
    await page.getByRole("button", { name: "文字コードを選ぶ" }).click();
    await page.getByRole("dialog").getByRole("combobox").selectOption("windows-1252");
    await page.getByRole("button", { name: "開き直す" }).click();
    await expect(page.getByRole("dialog")).toContainText("保存していない変更を破棄");
  };
  await reopen();
  await page.keyboard.press("Escape");
  expect(await cellText(page, 0, 0)).toBe("Paris");
  await reopen();
  await page.getByRole("button", { name: "開き直す" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("Málaga");
});

test("版番号の末尾の0が失われる可能性を列名とともに知らせる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("version.csv", "版番号\n1.10\n1.20\n1.9\n"));
  await expect(page.getByTestId("notice")).toContainText("「版番号」");
  await expect(page.getByTestId("notice")).toContainText("元の表記");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1.1");
});

test.describe("時差付きCSV", () => {
  test.use({ timezoneId: "Asia/Tokyo" });
  test("日時を現地時刻に直し、列名と変換件数を知らせる", async ({ page }) => {
    await openApp(page);
    await importCsv(page, csv("time.csv", "受信日時\n2024-01-05T09:00:00Z\n2024-01-05 10:00:00\n"));
    await expect(page.getByTestId("notice")).toContainText("「受信日時」の1件");
    await expect(page.getByTestId("notice")).toContainText("時差");
    await expect.poll(() => cellText(page, 0, 0)).toMatch(/^2024-01-05 18:00(:00)?$/);
  });
});
