import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures";
import { HEADER_HEIGHT, ROW_HEIGHT } from "../helpers";
import { closeMacro, macroEditor, runOnBook } from "../interface/macroEditor";
import { readSampleParam } from "../../../src/ui/files/sample";

test("アプリとしてインストールできる情報（manifest）とアイコンがある", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  // 置く場所のパスによらず動くよう、相対パス
  expect(href).toBe("./manifest.webmanifest");
  type Icon = { src: string; sizes: string };
  const manifest = (await (await request.get(href!)).json()) as { icons: Icon[]; file_handlers: { icons?: Icon[] }[] };
  expect(manifest).toMatchObject({ name: "Bluut", short_name: "Bluut", display: "standalone", start_url: "./" });
  expect(manifest.icons.map((i) => i.sizes)).toEqual(["192x192", "512x512", "any"]);
  for (const icon of [...manifest.icons, ...manifest.file_handlers.flatMap((handler) => handler.icons ?? [])]) {
    const response = await request.get(`/${icon.src}`);
    expect(response.ok(), icon.src).toBe(true);
    const hash = createHash("sha256").update(await response.body()).digest("hex").slice(0, 12);
    expect(icon.src).toMatch(new RegExp(`\\?v=${hash}$`));
  }
});

test("更新時に同じ場所の古いキャッシュだけを削除し、旧URLと別の設置先は残す", async ({ page }) => {
  await page.goto("/licenses.txt");
  const base = new URL("/", page.url()).href;
  const other = ["frogel-previous", `bluut-${base}other/::previous`];
  const old = `bluut-${base}::previous`;
  await page.evaluate(async (keys) => {
    for (const key of keys) await caches.open(key);
  }, [...other, old]);
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const keys = await page.evaluate(() => caches.keys());
  expect(keys).toEqual(expect.arrayContaining(other));
  expect(keys).not.toContain(old);
});

test("一度開けば、ネットにつながっていなくても開いて使える", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // Service Worker が動き出し、画面と計算エンジンのファイルを取り置くまで待つ
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const name = (await caches.keys()).find((k) => k.startsWith("bluut-"));
        const keys = name ? await (await caches.open(name)).keys() : [];
        const names = keys.map((k) => new URL(k.url).pathname);
        return {
          controlled: !!navigator.serviceWorker.controller,
          page: names.includes("/"),
          app: names.some((n) => /\/assets\/index-.*\.js$/.test(n)),
          engine: names.some((n) => /\/assets\/worker-.*\.js$/.test(n)),
          compilers: names.filter((n) => /^\/assets\/typescript-.*\.js$/.test(n)).length,
          licenses: names.includes("/licenses.txt"),
          uiFont: names.includes("/fonts/NotoSansJP.woff2"),
        };
      }),
    )
    .toEqual({ controlled: true, page: true, app: true, engine: true, compilers: 1, licenses: true, uiFont: true });

  await context.setOffline(true);
  const iconsAvailable = await page.evaluate(async () => {
    const manifest = await (await fetch("./manifest.webmanifest")).json();
    return Promise.all(manifest.icons.map(async ({ src }: { src: string }) => (await fetch(src)).ok));
  });
  expect(iconsAvailable).toEqual([true, true, true]);
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  expect(await page.evaluate(async () => (await document.fonts.load('13px "Noto Sans JP"', "表")).length)).toBe(1);
  // 入力もできる（計算エンジンが動いている）
  // 公開版の起動ではテスト用の API を使わず、初期表示の先頭セルを押す。
  await page.getByRole("grid", { name: "表" }).click({ position: { x: 80, y: HEADER_HEIGHT + ROW_HEIGHT / 2 } });
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  // オフラインで初めてマクロを開き、エディター・型検査・実行環境も取り置きだけで使えることを確かめる。
  const dialog = await macroEditor(page);
  await dialog.getByTestId("macro-name").fill("オフライン確認");
  await dialog.getByTestId("script-source").fill('function main(book: Book): void { console.log("表の数", book.tableNames.length); }');
  await dialog.getByRole("button", { name: "ブックに反映" }).click();
  await expect(dialog.getByRole("status")).toContainText("ブックに反映しました");
  await runOnBook(dialog);
  await expect(dialog.getByTestId("macro-console")).toContainText("表の数 1");
  await closeMacro(dialog);
  await context.setOffline(false);
});

test("紹介ページ（about/・英語版 about/en/）とハンドブック（docs/）を一緒に載せる。開いても、オフライン用のアプリの画面は置き換わらない", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  const appIcon = readFileSync("public/icon.svg", "utf8");
  const checkFont = async (selector: string) => {
    const title = page.locator(selector);
    await expect(title).toHaveCSS("font-family", /^"?Outfit"?/);
    await expect(title).toHaveCSS("font-weight", "700");
    expect(await page.evaluate(async () => (await document.fonts.load('700 19px "Outfit"', "Bluut")).length)).toBe(1);
  };
  await checkFont(".app-title");
  const checkBrand = async () => {
    await checkFont("h1 .brand, .site-header .brand");
    await expect(page).toHaveTitle(/Bluut/);
    const brand = page.locator("h1 .brand, .site-header .brand");
    await expect(brand).toContainText("Bluut");
    await expect(brand).toHaveCSS("color", "rgb(8, 47, 209)");
    const icon = brand.locator("img");
    await expect(icon).toBeVisible();
    const favicon = await page.locator('link[rel="icon"]').evaluate((el: HTMLLinkElement) => el.href);
    await expect(icon).toHaveJSProperty("src", favicon);
    await icon.evaluate((img: HTMLImageElement) => img.decode());
    expect(await (await request.get(favicon)).text(), favicon).toBe(appIcon);
  };
  await page.goto("/about/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("列ごとに型を。");
  // 日英どちらのページも、サブパスに配置できる相対パスで素材を参照する。
  const checkMedia = async (lang: "ja" | "en") => {
    await checkBrand();
    const root = lang === "ja" ? "../" : "../../";
    for (const img of await page.locator("img").all()) {
      const src = (await img.getAttribute("src"))!;
      if (src.endsWith(".png")) expect(src.startsWith(`${root}images/`), src).toBe(true);
      const response = await request.get(new URL(src, page.url()).href);
      expect(response.ok(), src).toBe(true);
      expect(response.headers()["content-type"], src).toMatch(/^image\//);
    }
    const video = page.locator("video");
    await expect(video).toHaveAttribute("poster", `${root}videos/intro-${lang}.jpg`);
    const poster = await request.get(await video.evaluate((el: HTMLVideoElement) => el.poster));
    expect(poster.headers()["content-type"]).toMatch(/^image\/jpeg/);
    // MP4 は公開時に Releases から取得するため、CI では参照先だけを確認する。
    await expect(video.locator("source")).toHaveAttribute("src", `${root}videos/intro-${lang}.mp4`);
  };
  await checkMedia("ja");
  // アプリとサンプルへのリンクは公開した場所の URL（ファイルのまま開いても、手元のパスに飛ばない）。
  // 同じ内容がこのビルドの中にもあることを確かめる
  const PUBLIC = "https://tomy5.github.io/bluut/";
  await expect(page.getByRole("link", { name: "アプリを開く" }).first()).toHaveAttribute("href", PUBLIC);
  // 2種類のリンクが同じデータを指し、従来の公開 URL で元ファイルを取得できることを確認する。
  // 取得先が誤っていても、開発サーバーが HTML を 200 で返すことがある。
  const samples = [
    ["sales", "csv/01_売上_基本.csv", "01_売上_基本.csv"],
    ["long-text", "csv/14_長い文章.csv", "14_長い文章.csv"],
    ["formulas", "bluut/15_数式.bluut", "15_数式.bluut"],
    ["sales-100k", "large/売上_10万行.csv", "large/売上_10万行.csv"],
  ] as const;
  const checkLinks = async () => {
    const cards = page.locator(".downloads .download");
    await expect(cards).toHaveCount(samples.length);
    for (const [id, , file] of samples) {
      const open = page.locator(`a[href="${PUBLIC}?sample=${id}"]`);
      const card = cards.filter({ has: open });
      await expect(card.locator("a")).toHaveCount(2);
      await expect(card.locator("a[download]")).toHaveAttribute("href", PUBLIC + encodeURI(`samples/${file}`));
    }
  };
  await checkLinks();
  for (const [id, source, file] of samples) {
    const path = readSampleParam(`${PUBLIC}?sample=${id}`).path;
    expect(path, id).toBe(`samples/${file}`);
    const response = await request.get(encodeURI(`/${path}`));
    expect(response.ok(), file).toBe(true);
    const original = readFileSync(new URL(`../../../../../site/samples/${source}`, import.meta.url));
    expect((await response.body()).equals(original), file).toBe(true);
  }
  // ハンドブックも docs/ に載る
  // 左の目次の上のリンクで各ページを行き来でき、どれも見た目（handbook.css）と写真が届く
  await page.goto("/docs/");
  for (const [name, id] of [["ハンドブック", "features"], ["設計思想", "usable-over-capable"], ["企業で使うとき", "intranet"]] as const) {
    await page.locator(".pages").getByRole("link", { name }).click();
    await expect(page.locator(".pages [aria-current]")).toHaveText(name);
    await expect(page.locator(`#${id}`)).toBeVisible();
    await expect(page.locator(".layout")).toHaveCSS("display", "grid");
    await checkBrand();
    for (const img of await page.locator("img").all()) {
      const src = await img.evaluate((el: HTMLImageElement) => el.src);
      expect((await request.get(src)).ok(), src).toBe(true);
    }
  }
  // アプリの関数一覧から参照する解説も配信される
  await page.goto("/docs/formulas.html");
  await expect(page.locator("body")).toContainText("LOOKUP");
  await expect(page.locator("body")).toContainText("ROUND");
  // 前の URL で来ても、案内から移した先へ進める
  for (const [from, to] of [["enterprise", "enterprise.html"], ["screens-intranet", "enterprise.html#intranet"]] as const) {
    await page.goto(`/docs/#${from}`);
    await expect(page.locator(`#${from} a`)).toHaveAttribute("href", to);
  }
  await page.goto("/about/");

  // 英語版と行き来できる
  await page.getByRole("link", { name: "English" }).first().click();
  await expect(page).toHaveURL(/\/about\/en\/index\.html$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Typed columns.");
  await checkMedia("en");
  await checkLinks();

  // 取り置いたアプリの画面は、アプリのまま（紹介ページで上書きしていない）
  const cached = await page.evaluate(async () => {
    const name = (await caches.keys()).find((k) => k.startsWith("bluut-"));
    const cache = await caches.open(name!);
    const keys = (await cache.keys()).map((k) => new URL(k.url).pathname);
    const top = await cache.match("/", { ignoreVary: true });
    return { keys, top: top ? await top.text() : "" };
  });
  expect(cached.keys.some((k) => ["/about/", "/docs/", "/images/", "/videos/", "/samples/"].some((dir) => k.startsWith(dir)))).toBe(false);
  expect(cached.top.replace(/<[^>]+>/g, "")).not.toContain("列ごとに型を。");
  expect(cached.top).toContain("<title>Bluut</title>");
});
