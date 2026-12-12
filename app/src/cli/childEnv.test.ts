import { describe, expect, it } from "vitest";
import { childEnv } from "./childEnv";

describe("子のプロセスに渡す環境変数", () => {
  it("動かすのに要るものだけを渡し、知らない名前は渡さない", () => {
    const parent = {
      INIT_CWD: "/work",
      FROGEL_LANG: "ja",
      LANG: "ja_JP.UTF-8",
      LC_ALL: "C",
      TZ: "Asia/Tokyo",
      TMPDIR: "/tmp",
      PATH: "/usr/bin",
      HOME: "/home/x",
      GITHUB_TOKEN: "secret",
      LC_SECRET: "secret",
      FROGEL_TSC: "/tsc.js",
      NODE_OPTIONS: "--require x",
      VSCODE_INSPECTOR_OPTIONS: "{}",
    };
    expect(childEnv(parent, "/real/work")).toEqual({
      INIT_CWD: "/work",
      FROGEL_LANG: "ja",
      LANG: "ja_JP.UTF-8",
      LC_ALL: "C",
      TZ: "Asia/Tokyo",
      TMPDIR: "/tmp",
      FROGEL_REAL_BASE: "/real/work",
    });
  });

  it("Windows の書き方の名前も渡す", () => {
    expect(childEnv({ SystemRoot: "C:\\Windows", Temp: "C:\\Temp", Path: "C:\\bin" }, "C:\\w")).toEqual({
      SystemRoot: "C:\\Windows",
      Temp: "C:\\Temp",
      FROGEL_REAL_BASE: "C:\\w",
    });
  });
});
