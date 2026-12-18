import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { isRunnable, resolveNode } from "./nodePath";

const only = (...paths: string[]) => (path: string) => paths.includes(path);

describe("動かす Node の場所", () => {
  it("空なら PATH を前から探し、絶対パスで返す", () => {
    expect(resolveNode("", "/a:/b:/c", "darwin", only("/b/node", "/c/node"))).toBe("/b/node");
    expect(resolveNode(" node25 ", "/a:/b", "linux", only("/a/node", "/b/node25"))).toBe("/b/node25");
    expect(resolveNode("", "/a", "darwin", only())).toBeNull();
  });

  it("PATH の相対パスと空の欄は探さない（今のフォルダの node を動かさない）", () => {
    expect(resolveNode("", ".::bin:/b", "darwin", () => true)).toBe("/b/node");
    expect(resolveNode("", ".;;bin;C:\\nodejs", "win32", () => true)).toBe("C:\\nodejs\\node.exe");
    expect(resolveNode("", ".", "win32", () => true)).toBeNull();
  });

  it("Windows では .exe を補い、\" で囲んだ欄も読む", () => {
    expect(resolveNode("", '"C:\\Program Files\\nodejs";D:\\x', "win32", only("C:\\Program Files\\nodejs\\node.exe"))).toBe("C:\\Program Files\\nodejs\\node.exe");
    expect(resolveNode("node.exe", "C:\\n", "win32", only("C:\\n\\node.exe"))).toBe("C:\\n\\node.exe");
  });

  it("設定の絶対パスはそのまま使い、相対パスは使わない", () => {
    expect(resolveNode("/opt/node/bin/node", "/a", "darwin", only())).toBe("/opt/node/bin/node");
    expect(resolveNode("C:\\n\\node.exe", "", "win32", only())).toBe("C:\\n\\node.exe");
    expect(resolveNode("./node", "/a", "darwin", () => true)).toBeNull();
    expect(resolveNode(".\\node.exe", "C:\\a", "win32", () => true)).toBeNull();
  });

  it("起こせるファイルだけを認め、フォルダとないファイルは認めない", () => {
    expect(isRunnable(process.execPath)).toBe(true);
    expect(isRunnable(dirname(process.execPath))).toBe(false);
    expect(isRunnable(`${process.execPath}-none`)).toBe(false);
  });
});
