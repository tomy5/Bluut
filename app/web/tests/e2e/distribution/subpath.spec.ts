import { build } from "vite";
import { macroEditor } from "../interface/macroEditor";
import { createServer, type Server } from "node:http";
import { cp, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { expect, test, type Page } from "../fixtures";
import { SMALL_CSV, cellText, chooseFileToOpen, clickCell, waitForGridDrawn, withoutFilePickers } from "../helpers";

// 社内のサーバーの途中のパス（https://intra.example.co.jp/tools/bluut/ のような所）に、ビルドしたファイル（dist/）を
// そのまま置いたときに動くことを確かめる。ほかのテストと同じ dist/ を、ここで作る小さな静的ファイルのサーバーで配る
// （置き方の手順書に書く MIME の設定と同じものを返す）

const BASE = "/tools/bluut/";

/** 拡張子ごとの MIME（置き方の手順書の表と同じ） */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".bluut": "application/octet-stream",
};

let root = "dist";
test.afterEach(() => { root = "dist"; });
let server: Server;
let origin = "";
/** サーバーに届いたパス */
const served: string[] = [];

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
    served.push(path);
    if (!path.startsWith(BASE)) {
      res.writeHead(404).end();
      return;
    }
    let file = normalize(join(root, path.slice(BASE.length)));
    if (!file.startsWith(root)) {
      res.writeHead(404).end();
      return;
    }
    try {
      if ((await stat(file)).isDirectory()) file = join(file, "index.html");
      const body = await readFile(file);
      res.writeHead(200, { "Cache-Control": "no-store", "Content-Type": MIME[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const address = server.address();
  origin = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
});

test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function openAt(page: Page) {
  await withoutFilePickers(page);
  await page.goto(`${origin}${BASE}?debug`);
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
}

test("途中のパスに置いても、CSV を開き、フォント・アイコン・ライセンスの一覧がその場所から届く", async ({ page, request }) => {
  served.length = 0;
  await openAt(page);
  await chooseFileToOpen(page, SMALL_CSV);
  await expect(page.getByTestId("book-name")).toHaveText("sales-small");
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");

  // 端末のフォントだけで表示できても、同梱の書体を読み込めなければ失敗にする。
  expect(await page.evaluate(async () => (await document.fonts.load('600 13px "Noto Sans JP"', "操作")).length)).toBe(1);
  await expect.poll(() => page.evaluate(() => document.fonts.check('13px "Noto Sans Mono"'))).toBe(true);
  const favicon = await page.locator('link[rel="icon"]').evaluate((el: HTMLLinkElement) => el.href);
  expect(favicon).toBe(`${origin}${BASE}icon.svg`);
  expect((await request.get(favicon)).headers()["content-type"]).toContain("image/svg+xml");

  // ヘルプの「Bluut について」のライセンスの一覧は、同じ場所に一緒に載っているもの
  // （紹介ページへのリンクは、公開の場所（GitHub Pages）の絶対アドレスのまま）
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  await page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name: "Bluut について" }).click();
  const about = page.getByRole("dialog", { name: "Bluut について" });
  const licenses = new URL((await about.locator('a[href*="licenses.txt"]').getAttribute("href"))!, page.url()).href;
  expect(licenses).toBe(`${origin}${BASE}licenses.txt`);
  expect(await (await request.get(licenses)).text()).toContain("Noto Sans JP");

  // Service Worker はこの場所を受け持つ
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope)).toBe(`${origin}${BASE}`);
  // 置いた場所の外は読みにいかない
  expect(served.filter((path) => !path.startsWith(BASE))).toEqual([]);
});

test("途中のパスに置いても、一度開けばネットにつながっていなくても開いて使える", async ({ page, context }) => {
  await openAt(page);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const name = (await caches.keys()).find((k) => k.startsWith("bluut-"));
        const keys = name ? (await (await caches.open(name)).keys()).map((k) => new URL(k.url).pathname) : [];
        return !!navigator.serviceWorker.controller && keys.some((k) => k.endsWith(".wasm")) && keys.some((k) => /\/assets\/worker-.*\.js$/.test(k)) && keys.some((k) => k.endsWith(".woff2"));
      }),
    )
    .toBe(true);

  await context.setOffline(true);
  await openAt(page);
  await chooseFileToOpen(page, SMALL_CSV);
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
  await context.setOffline(false);
});

test("配信更新後も旧タブで未保存の値と初回のマクロ編集を維持する", async ({ page, context }, info) => {
  test.setTimeout(90_000);
  const next = info.outputPath("next");
  await build({
    logLevel: "error",
    build: { outDir: next },
    plugins: [{
      name: "change-macro-editor",
      transform(code, id) {
        if (id.endsWith("/ScriptsDialog.tsx")) return code + '\nconsole.debug("updated editor");';
      },
    }],
  });
  const editor = async (dir: string) => (await readdir(join(dir, "assets"))).find(file => /^ScriptsDialog-.*\.js$/.test(file));
  const oldFile = await editor(root);
  expect(oldFile).toBeDefined();
  expect(await editor(next)).not.toBe(oldFile);
  await openAt(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const prefix = `bluut-${origin}${BASE}::`;
  const oldCache = await page.evaluate(async p => (await caches.keys()).find(k => k.startsWith(p)), prefix);
  expect(oldCache).toBeDefined();
  await clickCell(page, 0, 0);
  await page.keyboard.type("123");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("123");

  const oldController = await page.evaluateHandle(() => navigator.serviceWorker.controller);
  root = next;
  const fresh = await context.newPage();
  await openAt(fresh);
  await fresh.evaluate(async () => (await navigator.serviceWorker.ready).update());
  // waitForFunction は Promise 自体を真と判定するため、同期的に旧タブの制御元を確認する。
  await page.waitForFunction((previous) => {
    const current = navigator.serviceWorker.controller;
    return current !== previous && current?.state === "activated";
  }, oldController);
  await oldController.dispose();
  expect((await context.request.get(origin + BASE + "assets/" + oldFile)).status()).toBe(404);
  await fresh.reload();
  await fresh.locator('[data-engine-status="ready"]').waitFor({ state: "attached" });
  await page.bringToFront();
  const response = page.waitForResponse(origin + BASE + "assets/" + oldFile);
  await macroEditor(page);
  expect((await response).fromServiceWorker()).toBe(true);
  expect(await cellText(page, 0, 0)).toBe("123");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  const versions = (tab: Page) => tab.evaluate(async p => (await caches.keys()).filter(k => k.startsWith(p)), prefix);
  const beforeClose = await versions(page);
  expect(beforeClose).toContain(oldCache);
  expect(beforeClose).toHaveLength(2);
  await page.close();
  await fresh.close();
  const reopened = await context.newPage();
  await openAt(reopened);
  await expect.poll(() => versions(reopened)).toEqual(beforeClose.filter(k => k !== oldCache));
});

test("新版のインストールに失敗しても、オフラインで旧版の画面と計算エンジンが起動する", async ({ page, context }, info) => {
  await openAt(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const scope = origin + BASE;
  const oldCache = await page.evaluate(async url => (await caches.keys()).find(k => k.startsWith("bluut-" + url + "::"))!, scope);
  const cachedHtml = () => page.evaluate(async ({ oldCache, scope }) =>
    (await caches.match(scope, { cacheName: oldCache, ignoreVary: true }))!.text(), { oldCache, scope });
  const original = await cachedHtml();

  // 新版の画面は配信済みだが、事前キャッシュの対象ファイルが一つ欠けている。
  const next = info.outputPath("incomplete");
  await cp(root, next, { recursive: true });
  const entry = original.match(/assets\/index-[\w-]+\.js/)![0];
  const updated = "assets/index-next.js";
  await rename(join(next, entry), join(next, updated));
  await writeFile(join(next, "index.html"), original.replaceAll(entry, updated));
  const script = await readFile(join(next, "sw.js"), "utf8");
  await writeFile(join(next, "sw.js"), script.replaceAll(entry, updated)
    .replace("const PRECACHE = [", 'const PRECACHE = ["missing.js",')
    .replace("const CACHE = cachePrefix + ", 'const CACHE = cachePrefix + "next-" + '));
  root = next;
  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const result = new Promise<string>(resolve => registration.addEventListener("updatefound", () => {
      const worker = registration.installing!;
      worker.addEventListener("statechange", () => {
        if (worker.state === "redundant" || worker.state === "activated") resolve(worker.state);
      });
    }, { once: true }));
    await registration.update();
    return result;
  });
  expect(state).toBe("redundant");
  expect(served).toContain(BASE + "missing.js");
  await openAt(page);
  await expect(page.locator('script[type="module"]')).toHaveAttribute("src", "./" + updated);
  expect(await cachedHtml()).toBe(original);
  expect(await page.evaluate(async ({ oldCache, url }) =>
    !!await caches.match(url, { cacheName: oldCache, ignoreVary: true }), { oldCache, url: scope + updated })).toBe(false);
  await context.setOffline(true);
  await openAt(page);
  await expect(page.locator('script[type="module"]')).toHaveAttribute("src", "./" + entry);
  await chooseFileToOpen(page, SMALL_CSV);
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
});
