import { expect, test } from "../fixtures";
import { SMALL_CSV, cellText, clickCell, downloadAs, importCsv, openApp, openSaved, saveBook, waitForGridDrawn } from "../helpers";

// 「データを外へ送らない」ことの確かめ。ふだんの操作を一通り行うあいだ、アプリが同じ場所（オリジン）以外へ
// 通信しないことを見る。ページ・Worker・Service Worker の通信をすべて数える（ブラウザの中の blob: と data: は通信ではないので除く）。
// 使う人がリンクを押して外のページへ移るのは、ここでは行わない（押したときだけの移動で、データは送らない）

test("CSV を開く・直す・探す・保存する・書き出す・開き直すあいだ、同じ場所以外へ通信しない", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const requests: string[] = [];
  context.on("request", (request) => requests.push(request.url()));
  // Content-Security-Policy に反して止められたもの（アプリの動きが CSP で壊れていないこと）
  await context.addInitScript(() => {
    const w = window as unknown as { __cspViolations: string[] };
    w.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });

  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);

  // セルを直す
  await clickCell(page, 0, 1);
  await page.keyboard.type("福岡");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("福岡");

  // 正規表現で探す（検索用の Worker を作る）
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("find-regex").click();
  await page.getByTestId("find-input").fill("^福");
  await expect(page.getByTestId("find-count")).toHaveText(/件/);
  await page.keyboard.press("Escape");

  // ヘルプの「Bluut について」と、ライブラリのライセンスの一覧を開く
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  await page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name: "Bluut について" }).click();
  await expect(page.getByRole("dialog", { name: "Bluut について" })).toBeVisible();
  await page.keyboard.press("Escape");

  // 保存（.bluut のダウンロード）・CSV と Excel 形式の書き出し・保存したファイルを開き直す
  const saved = await saveBook(page);
  await downloadAs(page, "CSV");
  await downloadAs(page, "Excel");
  await openSaved(page, saved);
  await expect.poll(() => cellText(page, 0, 1)).toBe("福岡");

  expect(await page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations)).toEqual([]);

  // 表示言語を切り替える（ほかの言語の文言を読み込む）
  await page.goto("/?lang=en");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByRole("tab", { name: "Actions" })).toBeVisible();

  // 通信を数えられていること（アプリと計算エンジンの読み込みが入っている）
  expect(requests.some((url) => /\/assets\/worker-.*\.js$/.test(url))).toBe(true);
  const outside = requests.filter((url) => !url.startsWith("blob:") && !url.startsWith("data:") && new URL(url).origin !== origin);
  expect(outside).toEqual([]);
});

// 別オリジンの応答は Playwright 内で完結させる。CORS や接続失敗を CSP による遮断と混同しない。
for (const withHeader of [false, true]) {
  test(`ページと計算エンジンの通信制限（CSP ヘッダー${withHeader ? "あり" : "なし"}）`, async ({ page, context }) => {
    const target = "https://probe.invalid/check";
    let requests = 0;
    await context.route(target, route => {
      requests++;
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: "ok" });
    });
    const engine = /\/assets\/worker-.*\.js$/;
    if (withHeader) {
      await context.route(engine, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, headers: {
          ...response.headers(),
          "content-security-policy": "connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
        } });
      });
    }
    const started = page.waitForEvent("worker", worker => engine.test(worker.url()));
    await openApp(page);
    const worker = await started;
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", /connect-src 'self'/);
    const probe = (url: string) => fetch(url).then(response => response.text(), () => "blocked");
    expect(await page.evaluate(probe, target)).toBe("blocked");
    expect(requests).toBe(0);
    expect(await worker.evaluate(probe, target)).toBe(withHeader ? "blocked" : "ok");
    expect(requests).toBe(withHeader ? 0 : 1);
    // Service Worker が同じスクリプトを事前取得中なら、応答の差し替えが終わるまで待つ。
    await context.unrouteAll({ behavior: "wait" });
  });
}
