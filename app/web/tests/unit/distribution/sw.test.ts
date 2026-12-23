import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";

test("更新処理は開いている画面に必要な旧版キャッシュを消さない", async () => {
  const scope = "https://example.org/tools/bluut/";
  const old = "bluut-" + scope + "::previous";
  const deleted: string[] = [];
  let activate!: (event: { waitUntil: (p: Promise<void>) => void }) => void;
  let message!: (event: { data: string; waitUntil: (p: Promise<void>) => void }) => void;
  let readers: Response | undefined;
  let clients = [{ id: "old-tab", url: scope }];
  const cache = {
    match: async (url: string) => url === scope ? new Response("previous") : readers?.clone(),
    put: async (_url: string, value: Response) => { readers = value; },
  };
  runInNewContext(await readFile("src/pwa/sw.js", "utf8"), {
    URL, Response, __PRECACHE__: [], __VERSION__: "new",
    self: {
      registration: { scope },
      clients: { claim: async () => {}, matchAll: async () => clients },
      addEventListener(name: string, fn: typeof activate | typeof message) {
        if (name === "activate") activate = fn as typeof activate;
        if (name === "message") message = fn;
      },
    },
    caches: {
      keys: async () => [old],
      match: async (url: string, options: { cacheName: string }) => {
        expect(options.cacheName).toBe(old);
        return cache.match(url);
      },
      open: async () => cache,
      delete: async (name: string) => deleted.push(name),
    },
  });
  async function update() {
    let done!: Promise<void>;
    activate({ waitUntil(p) { done = p; } });
    await done;
  }
  await update();
  expect(deleted).not.toContain(old);
  // さらに更新されても、あとから開いたタブは旧版の寿命を延ばさない。
  clients.push({ id: "new-tab", url: scope });
  await update();
  expect(deleted).not.toContain(old);
  // 遷移直後には旧タブがまだ見えても、読み込み後の再確認で閉じていれば回収する。
  async function loaded() {
    let done!: Promise<void>;
    message({ data: "bluut:collect-caches", waitUntil(p) { done = p; } });
    await done;
  }
  await loaded();
  expect(deleted).not.toContain(old);
  clients = clients.slice(1);
  await loaded();
  expect(deleted).toEqual([old]);
});
