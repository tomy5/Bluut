import { expect, it, vi } from "vitest";
import { desktopAccess } from "./desktop";

function setup() {
  const handle = { id: "test", name: "book.bluut" };
  const api = {
    open: async () => handle,
    save: async () => handle,
    launch: async () => null,
    drop: async () => null,
    stat: async () => ({ size: 1, lastModified: 10 }),
    read: async () => Uint8Array.of(1),
    begin: async () => {},
    append: async () => {},
    finish: async () => {},
    abort: async () => {},
    release: vi.fn(async (_id: string) => {}),
  };
  return { api, handle, access: desktopAccess(api, () => {}) };
}

it("ファイルの読み取り失敗時はブックに渡らなかった権限を解放する", async () => {
  const { api, handle, access } = setup();
  api.read = async () => { throw new Error("read failed"); };
  await expect(access.pickToOpen()).rejects.toThrow("read failed");
  expect(api.release).toHaveBeenCalledWith(handle.id);
});

it("同じ保存先の確認と書き込みが並行しても、最後の通信まで解放しない", async () => {
  const { api, handle, access } = setup();
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  api.read = async () => { await wait; return Uint8Array.of(1); };
  const reading = access.read(handle);
  const writing = access.write(handle, new Blob(["書き込み"]));
  access.release?.(handle);
  expect(await writing).toBe(10);
  expect(api.release).not.toHaveBeenCalled();
  resume();
  expect(await reading).toBeInstanceOf(File);
  expect(api.release).toHaveBeenCalledExactlyOnceWith(handle.id);
});
