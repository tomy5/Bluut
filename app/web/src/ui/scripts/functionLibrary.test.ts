import { describe, expect, it } from "vitest";
import type { FunctionInfo } from "../../shared/functionInfo";
import { functionBundle, mergeDefinitions, renameFunction, usesFunction } from "./functionLibrary";

const source = 'function TAX() { return 1; }\nfunction PRICE() { return TAX(); }\nfunction NOTE() { return "TAX()"; }';
function info(name: string, start: number, calls: string[] = []): FunctionInfo {
  const nameStart = source.indexOf(name, start);
  return {
    name, start, end: source.indexOf("}", start) + 1, nameStart, nameEnd: nameStart + name.length,
    usage: name + "()", result: "number", params: [], description: "", calls,
    callSites: calls.map(call => {
      const offset = source.indexOf(call, nameStart);
      return { name: call, start: offset, end: offset + call.length };
    }),
  };
}
const tax = info("TAX", 0);
const price = info("PRICE", source.indexOf("function PRICE"), ["TAX"]);
const functions = [tax, price, info("NOTE", source.indexOf("function NOTE"))];

describe("ユーザー定義関数の管理", () => {
  it("名前と呼び出しだけを書き換え、文字列は変えない", () => {
    expect(renameFunction(source, functions, tax, "NEW_TAX")).toBe(
      'function NEW_TAX() { return 1; }\nfunction PRICE() { return NEW_TAX(); }\nfunction NOTE() { return "TAX()"; }',
    );
  });

  it("列名・文字列・定数を除いて全角文字や改行を含む呼び出しを検出する", () => {
    expect(usesFunction('IF(TRUE, [TAX()], "TAX()") + {TAX()}', "TAX")).toBe(false);
    expect(usesFunction("SUM(＿ｔａｘ２\n（[金額]）)", "_TAX2")).toBe(true);
  });

  it("必要な関数だけを保存し、同じ定義の重複と異なる定義の上書きを防ぐ", () => {
    const bundle = functionBundle(source, functions, price);
    expect(bundle.map(d => d.name)).toEqual(["TAX", "PRICE"]);
    expect(mergeDefinitions(source.slice(0, tax.end), [tax], bundle)).toEqual({
      source: "function TAX() { return 1; }\n\nfunction PRICE() { return TAX(); }",
    });
    expect(mergeDefinitions(source.replace("1", "2"), functions, bundle)).toEqual({ conflict: "TAX" });
  });
});
