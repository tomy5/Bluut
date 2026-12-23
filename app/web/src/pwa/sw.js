// Bluut の Service Worker：一度開いたら、ネットにつながっていなくても開けるようにする（PWA）。
//
// ビルドのとき（vite.config.ts の serviceWorker プラグイン）に、下の PRECACHE と CACHE の印を
// そのビルドのファイルの一覧と版に置き換えて dist/sw.js にする。ビルドが変われば sw.js の内容も変わるので、
// ブラウザが新しいバージョンに入れ替え、古い画面が使うファイルはそのまま残す。
//
// - 入れたときに、画面・計算エンジン・アイコンなどアプリのファイルをすべて取り置く
// - 画面（index.html）はネットを先に使い、つながらないときだけ取り置きを使う（更新がすぐ届くように）
// - assets/ のファイルは名前にハッシュが付いていて内容が変わらないので、取り置きを先に使う
// - ブックの保存先は手元のファイル。自動復旧用の IndexedDB も含め、ここでは扱わない

const PRECACHE = __PRECACHE__;
const scope = self.registration.scope;
const cachePrefix = `bluut-${scope}::`;
const CACHE = cachePrefix + __VERSION__;
const assetsPath = new URL("assets/", scope).pathname;
const appPath = new URL(scope).pathname;
/** 紹介ページ（about/）とハンドブック（docs/）、その写真（images/）と動画（videos/）、サンプル（samples/）。アプリではないので扱わない */
const sitePaths = ["about/", "docs/", "images/", "videos/", "samples/"].map((path) => new URL(path, scope).pathname);
/**
 * 取り置きを探すときは Vary を見ない。画面は crossorigin 付きで読み込む（Origin の見出しが付く）ので、
 * サーバーが「Vary: Origin」を返すと、同じファイルなのに取り置きが見つからなくなるため
 */
const MATCH = { ignoreVary: true, cacheName: CACHE };

// 更新時に開いていたタブの ID を旧キャッシュに記録する。Worker が停止したり、さらに
// 更新されたりしても、その時点のタブがすべて閉じるまで遅延読み込み用のファイルを残す。
const readersKey = new URL("sw.js", scope).href; // Worker 自身はキャッシュ対象外

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const urls = [scope, ...PRECACHE.map((file) => new URL(file, scope).href)];
      await cache.addAll(urls.map((url) => new Request(url, { cache: "reload" })));
      // 過去の版への切り戻しでキャッシュを再利用する場合は、古い ID を捨てる。
      await cache.delete(readersKey);
      await self.skipWaiting();
    }),
  );
});

function previousCaches(keys) {
  return keys.filter((name) => name.startsWith(cachePrefix) && name !== CACHE);
}

async function collectCaches(activating) {
  if (!activating && self.registration.installing) return;
  const previous = previousCaches(await caches.keys());
  if (!previous.length) return;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const live = new Set(windows.filter((client) => {
    const path = new URL(client.url).pathname;
    return path === appPath || path === `${appPath}index.html`;
  }).map((client) => client.id));
  for (const name of previous) {
    // 別の回収処理が削除したキャッシュを open で作り直さない。
    const readers = await caches.match(readersKey, { cacheName: name });
    if (readers) {
      if ((await readers.json()).some((id) => live.has(id))) continue;
    } else {
      // 通常の遷移では、まだインストール中の新版を旧版とみなさない。
      if (!activating) continue;
      if (live.size && await caches.match(scope, { cacheName: name, ignoreVary: true })) {
        const cache = await caches.open(name);
        await cache.put(readersKey, new Response(JSON.stringify([...live])));
        continue;
      }
    }
    await caches.delete(name);
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(collectCaches(true).then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  if (event.data === "bluut:collect-caches") event.waitUntil(collectCaches(false));
});

async function matchAsset(request) {
  const current = await caches.match(request, MATCH);
  if (current) return current;
  for (const cacheName of previousCaches(await caches.keys())) {
    const old = await caches.match(request, { ...MATCH, cacheName });
    if (old) return old;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // アプリの画面のときだけ。紹介ページなどを開いたときに、その内容をアプリの画面として取り置かないように
    if (url.pathname !== appPath && url.pathname !== `${appPath}index.html`) return;
    event.waitUntil(collectCaches(false));
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) keep(scope, response.clone());
          return response;
        })
        .catch(() => caches.match(scope, MATCH).then((hit) => hit ?? Response.error())),
    );
    return;
  }
  if (!isCacheable(url)) return;
  if (url.pathname.startsWith(assetsPath)) {
    event.respondWith(
      matchAsset(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) keep(request, response.clone());
            return response;
          }),
      ),
    );
    return;
  }
  // アイコンなど：ネットを先に使い、つながらないときは取り置き
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) keep(request, response.clone());
        return response;
      })
      .catch(() => caches.match(request, MATCH).then((hit) => hit ?? Response.error())),
  );
});

/** このアプリのファイルだけを取り置く（Service Worker 自身は除く） */
function isCacheable(url) {
  return (
    url.origin === self.location.origin &&
    url.href.startsWith(scope) &&
    !url.pathname.endsWith("/sw.js") &&
    !sitePaths.some((path) => url.pathname.startsWith(path))
  );
}

function keep(key, response) {
  caches.open(CACHE).then((cache) => cache.put(key, response));
}
