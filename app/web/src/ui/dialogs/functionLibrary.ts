import type { FunctionInfo } from "../../shared/functionInfo";
import { highlightFormula } from "../../shared/formula/formulaHighlight";

// 名前と同じ文字列、コメント、引数は触らず、検査済みの宣言と呼び出しだけを書き換える。
export function renameFunction(source: string, functions: readonly FunctionInfo[], target: FunctionInfo, name: string): string {
  const ranges = functions.flatMap(f => f.callSites).filter(site => site.name === target.name);
  ranges.push({ name: target.name, start: target.nameStart, end: target.nameEnd });
  for (const { start, end } of ranges.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + name + source.slice(end);
  }
  return source;
}

export function usesFunction(formula: string | undefined, name: string): boolean {
  if (!formula) return false;
  return highlightFormula(formula).some(part =>
    part.kind === "function" && part.text.normalize("NFKC").toUpperCase() === name);
}

type Definition = { name: string; code: string };

// 依存する定義は一度だけ保存する。ほかの関数やブックのデータは含めない。
export function functionBundle(source: string, functions: readonly FunctionInfo[], root: FunctionInfo): Definition[] {
  const required = new Set([root.name]);
  for (const name of required) {
    for (const call of functions.find(f => f.name === name)!.calls) required.add(call);
  }
  return functions.filter(f => required.has(f.name)).map(f => ({ name: f.name, code: source.slice(f.start, f.end) }));
}

export function mergeDefinitions(source: string, functions: readonly FunctionInfo[], definitions: Definition[]) {
  const additions: string[] = [];
  for (const { name, code } of definitions) {
    const existing = functions.find(f => f.name === name);
    if (!existing) additions.push(code);
    else if (source.slice(existing.start, existing.end) !== code) return { conflict: name };
  }
  return { source: [source, ...additions].filter(Boolean).join("\n\n") };
}

const prefix = "bluut.functionLibrary.v1.";
const validName = /^[A-Z_][A-Z0-9_]*$/;
export type LibraryEntry = { name: string; raw: string; definitions: Definition[] };

export function readFunctions(): LibraryEntry[] | null {
  try {
    const result: LibraryEntry[] = [];
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      const raw = localStorage.getItem(key);
      if (!validName.test(name) || !raw || raw.length > 220_000) continue;
      let definitions;
      try { definitions = JSON.parse(raw); } catch { continue; }
      if (!Array.isArray(definitions) || definitions.length > 32 ||
          !definitions.every(d => d && typeof d.name === "string" && validName.test(d.name) &&
            typeof d.code === "string" && d.code.trim() && d.code.length <= 32768) ||
          !definitions.some(d => d.name === name)) continue;
      result.push({ name, raw, definitions });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return null;
  }
}

// 別のウィンドウが更新した内容を、古い一覧から上書き・削除しない。
export function storeFunction(name: string, previous: string | null, value: string | null) {
  const key = prefix + name;
  if (localStorage.getItem(key) !== previous) return false;
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  return true;
}
