// テーブルをまるごとクリップボードに入れる形と、そこから戻す処理。
// クリップボードには2つの形で入れる：
//  - タブ区切りのテキスト（text/plain）：Excel・テキストエディタに貼ったときに使われる。1行目は列名、値は編集用の文字
//    （数値は桁区切りなし、日付は 2026-12-07、真偽値は TRUE / FALSE、選択肢は名前）
//  - HTML（text/html）：同じ内容の表。<table> の data-frogel に、テーブル1つ分の専用ファイル（.bluut）を base64 で埋める。
//    Bluut に貼るときはこれを使い、型・書式・選択肢・値をそのまま戻す（読むときの確かめも .bluut と同じ）。
//    アプリ専用の形式（web custom formats）は Chrome でしか渡せないが、HTML ならどのブラウザでも渡せる

import { quoteTsv } from "../../../shared/tsv";
import { Table } from "../../store/table";
import { clipboardColumn } from "./columnText";
import { defaultContext } from "../../types/values";
import type { BookConstant } from "../../store/constant";
import { formulasOf, referencedConstants } from "../../formula/parse";
import { Workbook } from "../../workbook";
import { FileFormatError, readBluutInto, writeBluut } from "../bluut/codec";
import { msg } from "../../../shared/i18n";

// 旧版のタブへの貼り付けでも型や数式を失わないよう、転送用の属性名は固定する。
const ATTRIBUTE = "data-frogel";

function escapeHtml(text: string): string {
  if (!/[&<>"]/.test(text)) return text;
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function toBase64(bytes: Uint8Array): string {
  if ("toBase64" in bytes && typeof bytes.toBase64 === "function") return bytes.toBase64();
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  if ("fromBase64" in Uint8Array && typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(text);
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** テーブルの全部の行（絞り込みで隠れた行も）を、表示順にクリップボードの2つの形にする */
export async function tableToClipboard(
  table: Table,
  constants: readonly BookConstant[] = [],
  onProgress?: (loaded: number, total: number) => void,
): Promise<{ text: string; html: string }> {
  const names = table.columns.map((c) => c.meta.name);
  const single = names.length === 1 && table.rowCount > 0;
  const text = [names.map((n) => quoteTsv(n, single)).join("\t")];
  const chunks: string[] = [];
  const html = ["<tr>" + names.map((n) => "<th>" + escapeHtml(n) + "</th>").join("") + "</tr>"];
  const line = new Array<string>(names.length);
  const cells = new Array<string>(names.length);
  const readers = table.columns.map((column) => clipboardColumn(table, column, true));
  for (let r = 0; r < table.rowCount; r++) {
    // 前半はテキストと HTML、後半は専用ファイルの圧縮。行のまとまりごとに中断を受け付ける。
    if (onProgress && r % 16384 === 0) {
      if (r) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      onProgress(r, table.rowCount * 2);
    }
    const slot = table.slot(r);
    for (let c = 0; c < names.length; c++) {
      const value = readers[c]!(slot);
      line[c] = quoteTsv(value, single);
      cells[c] = escapeHtml(value);
    }
    text.push(line.join("\t"));
    html.push(cells.length ? "<tr><td>" + cells.join("</td><td>") + "</td></tr>" : "<tr></tr>");
    if (html.length >= 1024) {
      chunks.push(html.join(""));
      html.length = 0;
    }
  }
  chunks.push(html.join(""));
  if (single && line[0] === "") text.push("");
  // 計算列で使っている定数も一緒に持っていく（貼り付け先のブックになければ足す）
  const used = new Set(table.columns.flatMap((c) => formulasOf(c.meta).flatMap((f) => referencedConstants(f.source))));
  const file = await writeBluut(
    { tables: [table], constants: constants.filter((c) => used.has(c.meta.name)) },
    { onProgress: (done, total) => onProgress?.(total + done, 2 * total) },
  );
  const payload = toBase64(new Uint8Array(await file.arrayBuffer()));
  return {
    text: text.join("\n"),
    html: `<meta charset="utf-8"><table ${ATTRIBUTE}="${payload}">${chunks.join("")}</table>`,
  };
}

/**
 * クリップボードの HTML に Bluut のテーブルが入っていれば、それを読んで返す（id は仮のもの）。入っていなければ null。
 * 壊れていれば FileFormatError
 */
export async function tableFromClipboardHtml(html: string, onProgress?: (loaded: number, total: number) => void): Promise<{ table: Table; constants: BookConstant[] } | null> {
  const match = new RegExp(`${ATTRIBUTE}="([A-Za-z0-9+/=]+)"`).exec(html);
  if (!match) return null;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64(match[1]!);
  } catch {
    throw new FileFormatError(msg.io.clipboardBroken);
  }
  const holder = new Workbook(defaultContext);
  await readBluutInto(holder, new Blob([bytes]), onProgress);
  const table = holder.tables[0];
  if (!table || holder.tables.length !== 1) throw new FileFormatError(msg.io.clipboardInvalid);
  return { table, constants: holder.constants };
}
