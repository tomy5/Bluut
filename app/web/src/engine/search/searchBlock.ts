import type { ColumnMeta } from "../../shared/schema";
import type { MatchMode, SearchHits, SearchTask } from "../../shared/protocol";
import { editText, MS_PER_DAY, partsFromDatetime, ymdFromDays } from "../types/values";

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

/** 日（1970-01-01 からの日数）を ISO の形の文字にする。同じ日は1回だけ作る（日付の列は違う日が少ない） */
function dayFormatter(): (days: number) => string {
  const cache = new Map<number, string>();
  return (days) => {
    let text = cache.get(days);
    if (text === undefined) {
      const [y, m, d] = ymdFromDays(days);
      text = `${y}-${pad2(m)}-${pad2(d)}`;
      // 違う日が多すぎる列で取り置きが大きくなりすぎないように
      if (cache.size >= 100_000) cache.clear();
      cache.set(days, text);
    }
    return text;
  };
}

/** 編集用の文字を作る。検索語の桁数から一致し得ない値は変換を省く。 */
export function numericText(meta: ColumnMeta, query: string): (value: number) => string | null {
  if (meta.type === "date" || meta.type === "datetime") {
    // 5桁の年や小数を含むファイルは通常どおり確認する。
    if (/[0-9]{5}/.test(query)) {
      const unit = meta.type === "date" ? MS_PER_DAY : 1;
      const from = Date.UTC(1000, 0, 1) / unit;
      const to = Date.UTC(10000, 0, 1) / unit;
      return (v) => v >= from && v < to && Number.isInteger(v) ? null : editText(meta, v);
    }
    const day = dayFormatter();
    if (meta.type === "date") return day;
    return (v) => {
      const { days, h, m, s, ms } = partsFromDatetime(v);
      const seconds = ms !== 0 ? `:${pad2(s)}.${String(ms).padStart(3, "0")}` : s !== 0 ? `:${pad2(s)}` : "";
      return `${day(days)} ${pad2(h)}:${pad2(m)}${seconds}`;
    };
  }
  if ((meta.type === "number" || meta.type === "currency") && !meta.format.percent && /^[0-9]{2,}$/.test(query)) {
    const min = 10 ** Math.min(query.length - 1, 15);
    return (v) => Number.isInteger(v) && Math.abs(v) < min ? null : editText(meta, v);
  }
  return (v) => editText(meta, v);
}

/** 数値や日付など、文字の正規化が済んだ検索に使う。 */
export function plainMatcher(needle: string, mode: MatchMode = "contains"): (text: string) => boolean {
  switch (mode) {
    case "prefix": return (text) => text.startsWith(needle);
    case "suffix": return (text) => text.endsWith(needle);
    case "exact": return (text) => text === needle;
    case "contains": return (text) => text.includes(needle);
  }
}

/** 数値列の行ブロックを検索する。空セルは転送時に NaN に置き換えてある。 */
export function searchBlock({ columns, first, width, matchMode }: SearchTask): SearchHits {
  const hits: number[] = [];
  for (const { col, meta, needle, values } of columns) {
    const format = numericText(meta, needle);
    const matches = plainMatcher(needle, matchMode);
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (Number.isNaN(v)) continue;
      const text = format(v);
      if (text !== null && matches(text)) hits.push((first + i) * width + col);
    }
  }
  return Float64Array.from(hits);
}
