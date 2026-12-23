import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";

test("更新処理は開いている画面に必要な旧版キャッシュを消さない", async () => {
  const scope = "https://example.org/tools/bluut/";
  const old = "bluut-" + scope + "::previous";
  const deleted: string[] = [];
  let activate!: (event: { waitUntil: (p: Promise<void>) => void }) => void;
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
      addEventListener(name: string, fn: typeof activate) {
        if (name === "activate") activate = fn;
      },
    },
    caches: {
      keys: async () => [old],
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
  clients = clients.slice(1);
  await update();
  expect(deleted).toEqual([old]);
});
