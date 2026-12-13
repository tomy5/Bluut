import type { BookScripts } from "../shared/protocol";
import { scriptMessages } from "../shared/i18n/bookScripts";

/** ファイルを開く時点ではマクロをコードとして解釈しない。文字列の形式とサイズだけを確かめる。 */
export function checkedScripts(value: unknown): BookScripts | undefined {
  if (value === undefined) return undefined;
  const input = value as BookScripts;
  const invalid = () => new Error(scriptMessages().invalid);
  if (!input || typeof input.functions !== "string" || input.functions.length > 32768 ||
      !Array.isArray(input.macros) || input.macros.length > 32) throw invalid();
  const seen = new Set<string>();
  const macros = input.macros.map((macro) => {
    if (!macro || typeof macro.name !== "string" || !macro.name.trim() || macro.name !== macro.name.trim() ||
        macro.name.length > 64 || seen.has(macro.name) || typeof macro.source !== "string" ||
        !macro.source.trim() || macro.source.length > 64000) throw invalid();
    seen.add(macro.name);
    return { name: macro.name, source: macro.source };
  });
  return input.functions.trim() || macros.length ? { functions: input.functions, macros } : undefined;
}
