import { describe, expect, it } from "vitest";
import { extensionManifest, extensionNls } from "./manifest";

describe("VS Code の拡張の宣言", () => {
  it("宣言の %キー% は、全言語の nls にすべてあり、nls の言語どうしでキーがそろっている", () => {
    const manifest = JSON.stringify(extensionManifest("1.2.3"));
    const keys = [...manifest.matchAll(/"%(\w+)%"/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(0);
    const nls = extensionNls();
    expect(Object.keys(nls).sort()).toEqual([
      "package.nls.de.json", "package.nls.es.json", "package.nls.fr.json", "package.nls.it.json",
      "package.nls.ja.json", "package.nls.json", "package.nls.ko.json", "package.nls.zh-cn.json",
    ]);
    const english = Object.keys(nls["package.nls.json"]!).sort();
    for (const table of Object.values(nls)) {
      expect(Object.keys(table).sort()).toEqual(english);
      for (const k of keys) expect(table[k], k).toBeTruthy();
    }
  });

  it("動かす Node の場所は、開いたフォルダの設定では決められない", () => {
    const m = extensionManifest("1.2.3") as { contributes: { configuration: { properties: Record<string, { scope?: string }> } } };
    expect(m.contributes.configuration.properties["frogel.nodePath"]!.scope).toBe("machine");
  });

  it("版は渡したものになり、デバッガーの種類は frogel", () => {
    const m = extensionManifest("1.2.3") as { version: string; contributes: { debuggers: { type: string }[] } };
    expect(m.version).toBe("1.2.3");
    expect(m.contributes.debuggers[0]!.type).toBe("frogel");
  });
});
