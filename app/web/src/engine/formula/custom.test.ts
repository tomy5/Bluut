import { describe, expect, it } from "vitest";
import { Table } from "../store/table";
import { compileFormula, RowError } from "./compile";
import { compileFunctions } from "./custom";
import { FormulaError } from "./parse";
import { envFor } from "./recalc";

const source = `
export function TAX(amount: number): number {
  if (amount <= 0) return 0;
  const rate: number = 0.1;
  return Math.floor(amount * rate);
}
export function LABEL(name: string, active: boolean): string {
  return active && name !== "" ? name + "!" : "–";
}
function RATIO(value: number, count: number): number {
  return value / count;
}`;

describe("ブックのユーザー定義関数", () => {
  it("同じ表で複数の関数を呼べる。定数は毎回計算し、別の表には漏れない", async () => {
    const table = new Table("t1", "表");
    table.customFunctions = await compileFunctions(source);
    const env = envFor(table, 0, []);
    const run = (input: string) => compileFormula(input, env).evaluate(0);
    expect(run("tax(129) + TAX(40)")).toBe(16);
    expect(run("TAX(-1)")).toBe(0);
    expect(run('LABEL("入力", TRUE)')).toBe("入力!");
    expect(run('LABEL("", TRUE)')).toBe("–");
    expect(run('LABEL("入力", FALSE)')).toBe("–");
    expect(() => compileFormula("TAX(10)", envFor(new Table("t2", "別の表"), 0, []))).toThrow(FormulaError);
    expect(() => run('TAX("10")')).toThrow(FormulaError);
    expect(() => run("TAX(1, 2)")).toThrow(FormulaError);
  });

  it("テンプレート文字列で引数、計算結果、真偽値を埋め込み、長さの上限を守る", async () => {
    const defs = await compileFunctions('function LABEL(item: string, n: number): string { const qty = Math.floor(n); return `${item} × ${qty + 1} (${n > 0})`; }');
    const label = defs.get("LABEL")!;
    expect(label.evaluate(["本", 2.5])).toBe("本 × 3 (true)");
    expect(label.evaluate(["a".repeat(100_000), 1])).toBeInstanceOf(RowError);
  });

  it("後ろの関数も引数ごとに独立して呼び、JSDoc と呼び出し位置を返す", async () => {
    const code = `/** 税込価格
 * @param x 税抜価格
 */
function TOTAL(x: number): number { return x + Tax(x); }
function Tax(x: number): number { const rate = 0.1; return Math.floor(x * rate); }`;
    const defs = await compileFunctions(code);
    expect([...defs.keys()]).toEqual(["TOTAL", "TAX"]);
    const fn = defs.get("TOTAL")!;
    expect(fn.evaluate([119])).toBe(130);
    expect(fn.info).toMatchObject({ description: "税込価格", params: [{ name: "x", type: "number", description: "税抜価格" }],
      result: "number", calls: ["TAX"], start: 0 });
    const [site] = fn.info.callSites;
    expect(code.slice(site!.start, site!.end)).toBe("Tax");
  });

  it("文字列処理と型変換を連結し、変換失敗や過大な出力は行エラーにする", async () => {
    const defs = await compileFunctions(`
      function FORMAT(x: string): string {
        const key = x.trim().toUpperCase().replace("AB", "cD").toLowerCase();
        if (key.startsWith("c") && key.includes("d") && key.endsWith("0")) return key.slice(1).padStart(5, "0");
        return String(key.length);
      }
      function CALC(x: string): number { return Math.pow(Number(x), 2) + Math.log(Math.exp(1)); }
      function PAD(n: number): string { return "a".padStart(n); }
      function WRAP(x: string): number { return CALC(x) + 1; }
    `);
    expect(defs.get("FORMAT")!.evaluate([" ab0 "])).toBe("000d0");
    expect(defs.get("FORMAT")!.evaluate(["xyz"])).toBe("3");
    expect(defs.get("CALC")!.evaluate(["3"])).toBe(10);
    expect(defs.get("WRAP")!.evaluate(["bad"])).toBeInstanceOf(RowError);
    expect(defs.get("PAD")!.evaluate([1e12])).toBeInstanceOf(RowError);
  });

  it("引数の数・型を示し、間接再帰と呼び出しの過度な展開を拒否する", async () => {
    await expect(compileFunctions("function F(): number { return Math.round(1,2); }")).rejects.toThrow(/Math\.round\(x\)/);
    await expect(compileFunctions("function F(): number { return Math.abs(true); }")).rejects.toThrow(/number.*boolean/);
    await expect(compileFunctions("function F(): number { return G(); } function G(): number { return F(); }")).rejects.toThrow(FormulaError);
    const nested = Array.from({ length: 15 }, (_, i) => `function F${i}(): number { return ${i ? `F${i-1}() + F${i-1}()` : "1"}; }`);
    await expect(compileFunctions(nested.join("\n"))).rejects.toThrow(FormulaError);
  });

  it("ゼロ除算は該当行のエラーにする。後の計算は続行できる", async () => {
    const env = { column: () => null, today: 0, customFunctions: await compileFunctions(source) };
    expect(compileFormula("RATIO(12, 0)", env).evaluate(0)).toBeInstanceOf(RowError);
    expect(compileFormula("RATIO(12, 3)", env).evaluate(0)).toBe(4);
  });

  it("関数は32個、引数は16個、ソースは32,768文字まで登録できる", async () => {
    const definitions = Array.from({ length: 33 }, (_, i) => `function CUSTOM_${i}(): number { return ${i}; }`);
    expect((await compileFunctions(definitions.slice(0, 32).join("\n"))).size).toBe(32);
    await expect(compileFunctions(definitions.join("\n"))).rejects.toThrow(FormulaError);

    const define = (count: number) => {
      const args = Array.from({ length: count }, (_, i) => `arg${i}: number`);
      return `function FIRST_ARG(${args.join(", ")}): number { return arg0; }`;
    };
    expect((await compileFunctions(define(16).padEnd(32_768))).size).toBe(1);
    await expect(compileFunctions(define(17))).rejects.toThrow(FormulaError);
  });

  it.each([
    "function SUM(n: number): number { return n; }",
    "function A(): number { return 1; } function a(): number { return 2; }",
    "function BAD(x: number): string { return x; }",
    "function BAD(x: boolean): number { if (x) return 1; }",
    "function BAD(): number { return 1 + ; }",
    "function BAD(): number { return BAD(); }",
    "function BAD(): number { while (true) {} return 0; }",
    "function BAD(): number { return Math.random(); }",
    "function BAD(): string { return globalThis.location.href; }",
    "function BAD(): string { return `x${globalThis.location.href}`; }",
    "function BAD(): string { return `${missing}`; }",
    "function BAD(): string { return fetch('test'); }",
    "function BAD(): number { return 1; }".padEnd(32_769),
  ])("未対応の定義 %#: 登録を止める", async (input) => {
    await expect(compileFunctions(input)).rejects.toThrow(FormulaError);
  });
});
