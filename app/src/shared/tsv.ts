// クリップボード用のタブ区切りテキスト（Excel・Google スプレッドシートと同じ形式）。
// タブ・改行・引用符を含む値は "…" で囲み、中の " は "" にする。

import { CsvSyntaxError, CsvTokenizer } from "./csvTokenizer";

/** 1列の桁区切り金額を CSV と誤認しない。 */
const GROUPED_NUMBERS = /^(?:[ \u3000]*[¥￥$€]?[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:円|%)?[ \u3000]*(?:\r\n?|\n|$))+$/;

/** ファイルと同じ解析器で、複数のレコードの列数が揃うときだけ CSV と判断する。 */
export function isClipboardCsv(text: string, rows?: string[][]): boolean {
  if (text.includes("\t") || !text.includes(",") || !/[\r\n]/.test(text) || GROUPED_NUMBERS.test(text)) return false;
  let count = 0;
  let width = 0;
  let uniform = true;
  let row: string[] = [];
  const tokenizer = new CsvTokenizer({
    field(col, source, start, end) {
      if (rows && uniform) row[col] = source.slice(start, end);
    },
    endRow(fields) {
      if (!count) width = fields;
      if (fields < 2 || fields !== width) uniform = false;
      if (rows && uniform) {
        rows.push(row);
        row = [];
      }
      count++;
    },
  });
  try {
    tokenizer.push(text);
    tokenizer.end();
    return uniform && count >= 2;
  } catch (error) {
    if (error instanceof CsvSyntaxError) return false;
    throw error;
  }
}

export function parseClipboard(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  return isClipboardCsv(input, rows) ? rows : parseTsv(input);
}

export function quoteTsv(value: string, singleColumn: boolean): string {
  if (!/[\t\r\n"]/.test(value) && !(singleColumn && value.includes(","))) return value;
  return '"' + value.replaceAll('"', '""') + '"';
}

/**
 * 行と列の値をタブ区切りテキストにする。末尾には改行を付けない。
 * ただし最後の行が空のセル1つだけなら、改行を1つ足す（貼り付ける側は末尾の改行を無視するので、足さないとその行が抜ける）
 */
export function toTsv(rows: readonly (readonly string[])[]): string {
  // 複数行の1列だけをコピーしたとき、貼り付け先でカンマを CSV の区切りと誤認させない。
  const singleColumn = rows.length > 1 && rows[0]?.length === 1;
  const text = rows
    .map((row) => row.map((v) => quoteTsv(v, singleColumn)).join("\t"))
    .join("\n");
  const last = rows.at(-1);
  return last?.length === 1 && last[0] === "" ? `${text}\n` : text;
}

/** タブ区切りテキストを行と列に分ける。末尾の改行は無視する */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const n = text.length;
  if (n === 0) return [];
  for (;;) {
    let value = "";
    if (text[i] === '"') {
      // 引用符で囲んだ値。閉じ引用符のあとに区切りが来なければ、ただの文字として扱う
      let j = i + 1;
      let buf = "";
      let closed = false;
      while (j < n) {
        const q = text.indexOf('"', j);
        if (q === -1) break;
        buf += text.slice(j, q);
        if (text[q + 1] === '"') {
          buf += '"';
          j = q + 2;
          continue;
        }
        const next = text[q + 1];
        if (next === undefined || next === "\t" || next === "\n" || next === "\r") {
          closed = true;
          value = buf;
          i = q + 1;
        }
        break;
      }
      if (!closed) {
        const end = nextDelimiter(text, i);
        value = text.slice(i, end);
        i = end;
      }
    } else {
      const end = nextDelimiter(text, i);
      value = text.slice(i, end);
      i = end;
    }
    row.push(value);
    if (i >= n) {
      rows.push(row);
      break;
    }
    const c = text[i];
    if (c === "\t") {
      i++;
      continue;
    }
    // 改行
    rows.push(row);
    row = [];
    i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
    if (i >= n) break;
  }
  return rows;
}

function nextDelimiter(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\t" || c === "\n" || c === "\r") return i;
  }
  return text.length;
}

/**
 * タブ区切りテキストの行と列を入れ替える（行と列を入れ替えた表示でコピーしたとき、見えているとおりの並びにする）。
 * 短い行は空の値で埋める
 */
export function transposeTsv(text: string): string {
  const rows = parseTsv(text);
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const out: string[][] = [];
  for (let c = 0; c < width; c++) out.push(rows.map((r) => r[c] ?? ""));
  return toTsv(out);
}
