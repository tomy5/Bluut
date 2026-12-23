import { expect, it, vi } from "vitest";
import { desktopAccess } from "./desktop";

function setup() {
  const handle = { id: "test", name: "book.bluut" };
  const api = {
    open: async () => handle,
    save: async () => handle,
    launch: async () => null,
    drop: async () => null,
    stat: async () => ({ size: 1, lastModified: 10, identity: "original" }),
    read: async () => Uint8Array.of(1),
    begin: async () => {},
    append: async () => {},
    finish: async () => ({ size: 1, lastModified: 10, identity: "saved" }),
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
  const writing = access.write(handle, new Blob(["書き込み"]), null);
  access.release?.(handle);
  expect(await writing).toEqual({ size: 1, lastModified: 10, identity: "saved" });
  expect(api.release).not.toHaveBeenCalled();
  resume();
  expect(await reading).toBeInstanceOf(File);
  expect(api.release).toHaveBeenCalledExactlyOnceWith(handle.id);
});

it("読み取り中にサイズと更新日時が同じ別ファイルに替わったら開かない", async () => {
  const { api, access } = setup();
  let calls = 0;
  api.stat = async () => ({ size: 1, lastModified: 10, identity: String(++calls) });
  await expect(access.pickToOpen()).rejects.toThrow();
});

it("外部変更の監視では同じ版の読み込みを省き、同時刻・同サイズの別ファイルを読み直す", async () => {
  const { api, handle, access } = setup();
  const original = await api.stat();
  const read = vi.spyOn(api, "read");
  expect(await access.read(handle, original)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  api.stat = async () => ({ ...original, identity: "replaced" });
  expect(await access.read(handle, original)).toMatchObject({ identity: "replaced" });
  expect(read).toHaveBeenCalledOnce();
});

it("分割読み込みの最後が欠けたら部分データを渡さず、再試行で全体を取得する", async () => {
  const { api, handle, access } = setup();
  const chunk = 4 * 1024 * 1024;
  api.stat = async () => ({ size: chunk + 1, lastModified: 10, identity: "original" });
  const read = vi.spyOn(api, "read");
  read.mockResolvedValueOnce(new Uint8Array(chunk)).mockResolvedValueOnce(new Uint8Array(0));
  await expect(access.pickToOpen()).rejects.toThrow();
  expect(api.release).toHaveBeenCalledExactlyOnceWith(handle.id);
  read.mockResolvedValueOnce(new Uint8Array(chunk)).mockResolvedValueOnce(Uint8Array.of(42));
  const opened = await access.pickToOpen();
  expect(opened?.file.size).toBe(chunk + 1);
  expect(await opened?.file.slice(-1).text()).toBe("*");
});

it("リンクを扱えない場合は開く操作と別名保存を区別して案内する", async () => {
  const { api } = setup();
  const access = desktopAccess({
    ...api,
    open: async () => ({ error: "BLUUT_BAD_LINK" }),
    save: async () => ({ error: "BLUUT_SAVE_LINK" }),
  }, () => {});
  await expect(access.pickToOpen()).rejects.toThrow("リンク先を開けません");
  await expect(access.pickToSave("表.csv", "csv")).rejects.toThrow("実際のファイルを選んでください");
});
