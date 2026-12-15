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
    "function BAD(): string { return fetch('test'); }",
    "function BAD(): number { return 1; }".padEnd(32_769),
  ])("未対応の定義 %#: 登録を止める", async (input) => {
    await expect(compileFunctions(input)).rejects.toThrow(FormulaError);
  });
});
