import { describe, expect, it } from "vitest";
import { FileWriteError, writeToFile } from "./localFile";

/** 一時ファイルへの書き込みと close() による置き換えを模擬する */
function fakeHandle(original: string, fail: "write" | "close" | null) {
  const file = { content: original, aborted: false };
  const handle = {
    name: "売上.bluut",
    async getFile() {
      return { lastModified: 1, size: new Blob([file.content]).size };
    },
    async createWritable() {
      let pending = "";
      return {
        async write(data: Blob) {
          if (fail === "write") throw new DOMException("disk full", "QuotaExceededError");
          pending += await data.text();
        },
        async close() {
          if (fail === "close") throw new Error("closed");
          file.content = pending;
        },
        async abort() {
          file.aborted = true;
        },
      };
    },
  };
  return { file, handle: handle as unknown as FileSystemFileHandle };
}

describe("writeToFile", () => {
  it("書けたら内容を入れ替える", async () => {
    const { file, handle } = fakeHandle("前の中身", null);
    expect(await writeToFile(handle, new Blob(["新しい中身"]), { lastModified: 1, size: 12 })).toMatchObject({ lastModified: 1, size: 15 });
    expect(file.content).toBe("新しい中身");
    expect(file.aborted).toBe(false);
  });

  it.each([
    ["write", "ディスクの空きが足りない"],
    ["close", "closed"],
  ] as const)("%s の失敗時は abort して元の内容と理由を保つ", async (fail, reason) => {
    const { file, handle } = fakeHandle("前の中身", fail);
    const writing = writeToFile(handle, new Blob(["新しい中身"]), { lastModified: 1, size: 12 });
    await expect(writing).rejects.toBeInstanceOf(FileWriteError);
    await expect(writing).rejects.toThrow(reason);
    await expect(writing).rejects.toThrow("売上.bluut");
    expect(file).toEqual({ content: "前の中身", aborted: true });
  });

  it("書き込み許可を得られなければ、元の内容を保って知らせる", async () => {
    const { file, handle } = fakeHandle("前の中身", null);
    const denied = Object.assign(handle, {
      queryPermission: async () => "prompt",
      requestPermission: async () => "denied",
    });
    await expect(writeToFile(denied, new Blob(["新しい中身"]), null)).rejects.toThrow("書き込む許可がありません");
    expect(file).toEqual({ content: "前の中身", aborted: false });
  });
});

it("一時ファイルの書き込み中に同じ時刻でサイズが変わったら確定しない", async () => {
  const { file, handle } = fakeHandle("old", null);
  handle.getFile = async () => new File(["changed"], handle.name, { lastModified: 1 });
  await expect(writeToFile(handle, new Blob(["new"]), { lastModified: 1, size: 3 })).rejects.toThrow();
  expect(file).toEqual({ content: "old", aborted: true });
});
