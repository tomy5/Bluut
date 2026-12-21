import { msg } from "./i18n";

/** 数式の候補と引数の案内。位置情報や実行処理をブックの表示情報に載せない。 */
export type FunctionSignature = {
  name: string;
  usage: string;
  description: string;
  params: { name: string; type: string; description: string }[];
  result: string;
};

export type FunctionInfo = FunctionSignature & {
  start: number;
  end: number;
  nameStart: number;
  nameEnd: number;
  calls: string[];
  callSites: { name: string; start: number; end: number }[];
};

export function typedUsage(fn: FunctionSignature): string {
  return fn.name + "(" + fn.params.map(p => p.name + ": " + p.type).join(", ") + "): " + fn.result;
}

/** 画面での改名と、ブックを開くときの検査で同じ予約名を使う。 */
export function validFunctionName(raw: string, builtins: readonly string[]): boolean {
  const name = raw.toUpperCase();
  return /^[A-Za-z_][A-Za-z_0-9]*$/.test(raw) && !builtins.includes(name) &&
    !Object.hasOwn(msg.formulaAliases, name) && !["TRUE", "FALSE", "AND", "OR", "NOT", "MATH"].includes(name);
}
