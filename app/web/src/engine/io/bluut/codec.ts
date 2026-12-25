// 専用ファイル（.bluut）の書き出しと読み込み。
//
// ファイル形式は ZIP。行は表示順に並べ直して書く（消した行の跡は残さない）。
//   manifest.json      形式のバージョンと、テーブル・列の定義（人が読めるテキスト）と、履歴の時点の一覧
//   blobs/<SHA-256>    列データ。名前はデータの SHA-256（16進）。データが同じなら、今の状態と時点で1つを使い回す
// 列データの種類（列の定義の files に、種類ごとのファイル名を書く）
//   bin      値。型付き配列をそのまま（リトルエンディアン）。テキストの辞書列は辞書の番号（Uint32）
//   null     空値のビット配列（1 = 空値。行 r は r/8 バイト目の r%8 ビット目）
//   dict     テキストの辞書列の値の一覧（JSON の文字列の配列）
//   strings  テキストの値をそのまま持つ列の値（JSON の文字列の配列）
// ブックの定数は値が1つずつなので、manifest.json の constants に値ごと書く（ないブックでは書かない）。
// 履歴の時点は manifest.json の snapshots に、テーブル・列・定数の定義ごと書く。
// 時点のデータは、残したときに圧縮してメモリに持ち（Workbook.blobs）、保存するときは圧縮し直さずにそのまま入れる

import { bindSavedChoices, isSavedFilters } from "../../query/filterPresets";
import type { SavedFilter, BookScripts } from "../../../shared/protocol";
import { ruleError } from "../../validation";
import { checkedScripts } from "../../scripts";
import {
  CHOICE_COLORS,
  COLUMN_TYPES,
  CURRENCIES,
  isKnownDatePattern,
  isKnownDatetimePattern,
  isKnownTimePattern,
  upgradeFormat,
  DEFAULT_FORMAT,
  MAX_CHOICES,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  SUMMARY_KINDS,
  type ColumnFormat,
  type ColumnMeta,
  type InputRule,
  type ChoiceOption,
  type SummaryKind,
} from "../../../shared/schema";
import { INITIAL_CAPACITY, TextColumn, TypedColumn, createColumn, storageFor, type Column, type Storage } from "../../store/column";
import { MS_PER_DAY } from "../../types/values";
import { isGroupSpec, type GroupSpec } from "../../../shared/group";
import { INITIAL_ORDER, Table } from "../../store/table";
import type { Workbook } from "../../workbook";
import { CONSTANT_TYPES, MAX_SNAPSHOT_MEMO, type ConstantType } from "../../../shared/protocol";
import { makeConstant, MAX_CONSTANT_MEMO, type BookConstant } from "../../store/constant";
import { ZipError, ZipReader, packBytes, packBytesSync, writeZip, writeZipSync, type PackedBlob, type ZipProgress } from "../zip";
import { msg } from "../../../shared/i18n";

// 既存の .bluut を旧版・新版の双方で読めるよう、形式識別子は改名前の値を維持する。
export const FILE_FORMAT = "frogel";
/** 現在または履歴で使う機能に応じて、設定を保持できる最小の形式で書く。 */
export const FILE_VERSION = 9;
const GROUP_VERSION = 8;
const VALIDATION_VERSION = 7;
const HISTORY_VERSION = 4;
const SCRIPT_VERSION = 5;
const TIME_VERSION = 6;
export const FILE_EXTENSION = ".bluut";
export const MANIFEST_NAME = "manifest.json";

/** 列の値の持ち方。計算列（formula）は値を書かず、開いたときに計算する */
export type ColumnEncoding = Exclude<Storage, "text"> | "dict" | "strings" | "formula";

/** 列データの種類 */
export type BlobKind = "null" | "bin" | "dict" | "strings";

/** files：列データの種類ごとのファイル名（SHA-256 の16進）。計算列は値を書かないので持たない */
export type FileColumn = ColumnMeta & { encoding: ColumnEncoding; files?: Partial<Record<BlobKind, string>> };

export type FileTable = {
  id: string;
  name: string;
  rowCount: number;
  frozenColumns: number;
  /** 縞模様（オンのときだけ書く） */
  rowStripes?: boolean;
  columnStripes?: boolean;
  /** 前の版で書いていた「集計行を出すか」。集計行はいつも出すようになったので、読み飛ばす（2026-12-09） */
  summaryRow?: boolean;
  /** 読み取り専用（オンのときだけ書く） */
  readOnly?: boolean;
  savedFilters?: SavedFilter[];
  group?: GroupSpec;
  groupStale?: boolean;
  groupFiltered?: boolean;
  nextColumnId: number;
  columns: FileColumn[];
};

/** 定数。value は型の値（テキストは文字、真偽値は 1・0、日付は日数、時刻は午前0時からのミリ秒、日時はミリ秒）。空なら null */
export type FileConstant = { id: string; name: string; type: ConstantType; format: ColumnFormat; memo?: string; value: number | string | null };

/**
 * 履歴の時点。履歴を残したときのテーブル・列・定数の定義で、列データはファイル名（SHA-256）で指す。
 * 時点の一覧は入れない。createdAt は残した日時（ISO 8601）、appVersion は残した Bluut のバージョン
 */
/** 履歴の時点。number は 1 からの通し番号（消しても使い回さない）。memo は空なら書かない */
export type FileSnapshot = { scripts?: BookScripts; number: number; memo?: string; createdAt: string; appVersion: string; tables: FileTable[]; constants?: FileConstant[] };

export type FileManifest = {
  scripts?: BookScripts;
  format: typeof FILE_FORMAT;
  version: number;
  byteOrder: "little";
  tables: FileTable[];
  /** ブックの定数（ないときは書かない） */
  constants?: FileConstant[];
  /** 履歴の時点（ないときは書かない） */
  snapshots?: FileSnapshot[];
  /** 次に残す時点の番号。時点をすべて消しても番号を使い回さないために持つ（まだ残したことがなければ書かない） */
  nextSnapshotNumber?: number;
};

/** ファイルが読めない理由（そのまま画面に出す） */
export class FileFormatError extends Error {}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/** ZIP 内の列データのパス */
export const blobPath = (hash: string) => `blobs/${hash}`;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value));

function inSlotOrder(table: Table): boolean {
  for (let r = 0; r < table.rowCount; r++) if (table.slot(r) !== r) return false;
  return true;
}

function nullBitmap(table: Table, data: Column, direct: boolean): Uint8Array {
  if (direct) {
    const bits = data.nullBytes(0, table.rowCount);
    // 保存対象の末尾より後ろ（削除した行など）のビットは持ち出さない。
    const tail = table.rowCount & 7;
    if (tail) bits[bits.length - 1]! &= (1 << tail) - 1;
    return bits;
  }
  const bits = new Uint8Array((table.rowCount + 7) >>> 3);
  for (let r = 0; r < table.rowCount; r++) if (data.isNull(table.slot(r))) bits[r >>> 3]! |= 1 << (r & 7);
  return bits;
}

type Part = { kind: BlobKind; data: Uint8Array };

/** 1列を、表示順に並べた値として、データの種類ごとのバイト列にする */
function encodeColumn(table: Table, data: Column, out: Part[], direct: boolean,
  deferred: (() => void)[] | undefined): ColumnEncoding {
  const n = table.rowCount;
  const bits = nullBitmap(table, data, direct);
  out.push({ kind: "null", data: bits });
  // 空値のスロットには削除済みの値があり得る。連続した有効値だけを一括コピーする。
  const dense = direct && !bits.some(Boolean);
  if (data instanceof TypedColumn) {
    if (dense) {
      out.push({ kind: "bin", data: new Uint8Array(data.values.slice(0, n).buffer) });
      return data.storage;
    }
    const values = TypedColumn.allocate(data.storage, n);
    const source = data.values;
    for (let r = 0; r < n; r++) values[r] = data.isNull(table.slot(r)) ? 0 : source[table.slot(r)]!;
    out.push({ kind: "bin", data: new Uint8Array(values.buffer) });
    return data.storage;
  }
  const text = data as TextColumn;
  if (text.encoding === "plain") {
    const strings = dense ? text.plainSlice(0, n) : new Array<string>(n);
    if (!dense) {
      for (let r = 0; r < n; r++) strings[r] = text.isNull(table.slot(r)) ? "" : text.get(table.slot(r));
    }
    // 不変の文字列への参照だけを先に確定し、復旧用の大きな JSON 化は編集に制御を返してから行う。
    if (deferred && n >= 32_768) {
      const part: Part = { kind: "strings", data: new Uint8Array() };
      out.push(part);
      deferred.push(() => { part.data = json(strings); });
    } else out.push({ kind: "strings", data: json(strings) });
    return "strings";
  }
  // 辞書：使っている値だけを、出てくる順に番号を振り直して書く（消した値をファイルに残さない）
  const dict = text.dictionary();
  const remap = new Int32Array(dict.length).fill(-1);
  const used: string[] = [];
  const codes = new Uint32Array(n);
  for (let r = 0; r < n; r++) {
    const slot = table.slot(r);
    if (text.isNull(slot)) continue;
    const old = text.code(slot);
    let code = remap[old]!;
    if (code < 0) {
      code = used.length;
      remap[old] = code;
      used.push(dict[old]!);
    }
    codes[r] = code;
  }
  if (used.length === 0) used.push("");
  out.push({ kind: "dict", data: json(used) });
  out.push({ kind: "bin", data: new Uint8Array(codes.buffer) });
  return "dict";
}

/** .bluut に書くもの。snapshots と、時点が参照するデータ blobs は Workbook が持つ（なければ履歴なし） */
export type BluutSource = Pick<Workbook, "tables"> & {
  scripts?: BookScripts | undefined;
  constants?: readonly BookConstant[];
  snapshots?: readonly FileSnapshot[];
  /** 次に残す時点の番号 */
  nextSnapshotNumber?: number;
  blobs?: ReadonlyMap<string, PackedBlob>;
};

/** データの SHA-256（16進） */
export async function sha256(data: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
  return hex(digest);
}

export function hex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

// 列の値と行順が同じなら表示順のバイト列も同じ。圧縮データは履歴と直近の保存先だけに持つ。
// 空行を除いた一時テーブルは列を共有するため、テーブルごとに区別する。
type SavedColumn = {
  orderVersion: number;
  version: number;
  encoding: ColumnEncoding;
  files: NonNullable<FileColumn["files"]>;
};
const savedColumns = new WeakMap<Table, WeakMap<Column, SavedColumn>>();

/** テーブルと定数の定義を作り、列データを種類ごとのバイト列にする（files は、データのファイル名が決まってから入れる） */
function describeBook(
  source: Pick<BluutSource, "tables" | "constants">,
  reuse?: (hash: string) => PackedBlob | undefined,
  isolate = false,
) {
  if (!LITTLE_ENDIAN) throw new FileFormatError(msg.bluut.cantSaveEndian);
  const parts: { column: FileColumn; part: Part }[] = [];
  const updates: (() => void)[] = [];
  const blobs = new Map<string, PackedBlob>();
  let reusedBytes = 0;
  const deferred: (() => void)[] = [];
  const tables = source.tables.map((t): FileTable => {
    let direct: boolean | undefined;
    return {
      id: t.id,
      name: t.name,
      rowCount: t.rowCount,
      frozenColumns: t.frozenColumns,
      ...(t.rowStripes && { rowStripes: true }),
      ...(t.columnStripes && { columnStripes: true }),
      ...(t.readOnly && { readOnly: true }),
      ...(t.savedFilters.length > 0 && { savedFilters: t.savedFilters }),
      // 絞り込みの適用状態は保存しないため、表示行だけの集計は開き直すと元表と範囲が異なる。
      ...(t.group && { group: t.group, groupStale: t.groupStale || t.groupFiltered, groupFiltered: t.groupFiltered }),
      nextColumnId: t.nextColumnId,
      columns: t.columns.map(({ meta: { choiceInference: _inference, ...meta }, data }): FileColumn => {
        // 計算列は式だけを書き、値は開いたときに再計算する。
        if (meta.formula !== undefined) return { ...meta, encoding: "formula" };
        const saved = reuse && savedColumns.get(t)?.get(data);
        if (reuse && saved && saved.orderVersion === t.orderVersion && saved.version === data.version) {
          const hashes = Object.values(saved.files);
          const packed = hashes.map(reuse);
          if (packed.every((blob) => blob !== undefined)) {
            packed.forEach((blob, i) => {
              blobs.set(hashes[i]!, blob);
              reusedBytes += blob.size;
            });
            return { ...meta, encoding: saved.encoding, files: { ...saved.files } };
          }
        }
        const own: Part[] = [];
        const column: FileColumn = { ...meta, encoding: encodeColumn(t, data, own, direct ??= inSlotOrder(t), isolate ? deferred : undefined), files: {} };
        if (reuse) {
          // 非同期処理中に編集されても、符号化時点の版にだけハッシュを紐付ける。
          const { orderVersion } = t;
          const { version } = data;
          updates.push(() => {
            let cache = savedColumns.get(t);
            if (!cache) {
              cache = new WeakMap();
              savedColumns.set(t, cache);
            }
            cache.set(data, { orderVersion, version, encoding: column.encoding, files: { ...column.files } });
          });
        }
        for (const part of own) parts.push({ column, part });
        return column;
      }),
    };
  });
  checkFormulaCapacity(tables);
  const constants: FileConstant[] = (source.constants ?? []).map((c) => ({
    id: c.meta.id,
    name: c.meta.name,
    type: c.meta.type as ConstantType,
    format: c.meta.format,
    ...(c.memo !== "" && { memo: c.memo }),
    value: c.data.isNull(0) ? null : c.data.get(0),
  }));
  // 復旧記録では圧縮中の編集を許す。値は encodeColumn でコピー済み。
  // 列定義の入れ子も分離し、後でハッシュを書き込む files だけ元の列定義と共有する。
  if (isolate) {
    const copy = structuredClone({ tables, constants });
    for (const [i, t] of tables.entries()) for (const [j, c] of t.columns.entries()) {
      if (c.files) copy.tables[i]!.columns[j]!.files = c.files;
    }
    return { ...copy, parts, blobs, reusedBytes, updates, deferred };
  }
  return { tables, constants, parts, blobs, reusedBytes, updates, deferred };
}

/** 書いたブック：定義と、使うデータ（名前 → 圧縮データ） */
export type PackedBook = { scripts?: BookScripts; tables: FileTable[]; constants: FileConstant[]; blobs: Map<string, PackedBlob> };

/**
 * 現在のブックの列をファイル名付きの圧縮データに変換する。known にあるデータ（時点が参照するデータ）は、圧縮し直さずに使い回す。
 * onProgress には、処理したバイト数と全体のバイト数を渡す
 */
export async function packBook(
  source: Pick<BluutSource, "tables" | "constants" | "scripts">,
  known: ReadonlyMap<string, PackedBlob> = new Map(),
  onProgress?: ZipProgress,
  previous?: ReadonlyMap<string, PackedBlob>,
  isolate = false,
): Promise<PackedBook> {
  const reuse = (hash: string) => known.get(hash) ?? previous?.get(hash);
  const { tables, constants, parts, blobs, reusedBytes, updates, deferred } = describeBook(source, reuse, isolate);
  while (deferred.length) {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    deferred.shift()!();
  }
  const total = parts.reduce((n, p) => n + p.part.data.length, reusedBytes);
  let done = reusedBytes;
  if (blobs.size) onProgress?.(done, total);
  // ハッシュと圧縮の同時処理量を制限する。単独で上限を超える部品は1件ずつ扱う。
  for (let start = 0; start < parts.length;) {
    let end = start;
    let bytes = 0;
    while (end < parts.length && end - start < 8) {
      const size = parts[end]!.part.data.length;
      if (end > start && bytes + size > 24 * 1024 * 1024) break;
      bytes += size;
      end++;
    }
    const batch = parts.slice(start, end);
    const hashes = await Promise.all(batch.map(({ part }) => sha256(part.data)));
    const pending = new Map<string, Promise<PackedBlob>>();
    for (const [i, { column, part }] of batch.entries()) {
      const hash = hashes[i]!;
      column.files![part.kind] = hash;
      if (blobs.has(hash) || pending.has(hash)) continue;
      pending.set(hash, Promise.resolve(reuse(hash) ?? packBytes(part.data)));
    }
    const packed = await Promise.all(pending.values());
    let i = 0;
    for (const hash of pending.keys()) blobs.set(hash, packed[i++]!);
    done += bytes;
    onProgress?.(done, total);
    start = end;
  }
  for (const update of updates) update();
  // 再利用した列も含め、常に列の順序で ZIP に格納する。
  const ordered = new Map<string, PackedBlob>();
  for (const hash of snapshotBlobNames([{ tables }])) ordered.set(hash, blobs.get(hash)!);
  return { tables, constants, blobs: ordered, ...(source.scripts && { scripts: source.scripts }) };
}

/** packBook を待たずにその場で（マクロを1手ずつ書き戻すとき）。hash は SHA-256 の16進を返す関数（Node の crypto など） */
function packBookSync(
  source: Pick<BluutSource, "tables" | "constants" | "scripts">,
  known: ReadonlyMap<string, PackedBlob>,
  hash: (data: Uint8Array) => string,
  deflate?: (data: Uint8Array) => Uint8Array,
): PackedBook {
  const { tables, constants, parts, blobs } = describeBook(source);
  for (const { column, part } of parts) {
    const name = hash(part.data);
    column.files![part.kind] = name;
    if (!blobs.has(name)) blobs.set(name, known.get(name) ?? packBytesSync(part.data, deflate));
  }
  return { tables, constants, blobs, ...(source.scripts && { scripts: source.scripts }) };
}

/** 時点が参照するデータの名前 */
export function snapshotBlobNames(snapshots: readonly Pick<FileSnapshot, "tables">[]): Set<string> {
  const names = new Set<string>();
  for (const s of snapshots) for (const t of s.tables) for (const c of t.columns) for (const h of Object.values(c.files ?? {})) names.add(h);
  return names;
}

function validTime(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < MS_PER_DAY;
}

/** 定義とデータを ZIP の項目にする（manifest を先頭に、データが続く）。時点のデータも入れる */
export function entriesOf(book: PackedBook, snapshots: readonly FileSnapshot[], snapshotBlobs: ReadonlyMap<string, PackedBlob>, nextNumber = 1):
  [{ name: string; data: Uint8Array }, ...{ name: string; packed: PackedBlob }[]] {
  checkFormulaCapacity(book.tables);
  for (const snapshot of snapshots) checkFormulaCapacity(snapshot.tables);
  const blobs = new Map(book.blobs);
  for (const name of snapshotBlobNames(snapshots)) {
    if (blobs.has(name)) continue;
    const blob = snapshotBlobs.get(name);
    // 時点のデータは、残したときか開いたときからメモリにある。なければ作りの誤り
    if (!blob) throw new FileFormatError(msg.bluut.snapshotDataMissing);
    blobs.set(name, blob);
  }
  const states = [book, ...snapshots];
  const manifest: FileManifest = {
    format: FILE_FORMAT,
    version: states.some(s => s.tables.some(t => t.savedFilters?.length)) ? FILE_VERSION
      : states.some(s => s.tables.some(t => t.group)) ? GROUP_VERSION : VALIDATION_VERSION,
    ...(book.scripts && { scripts: book.scripts }),
    byteOrder: "little",
    tables: book.tables,
    ...(book.constants.length > 0 && { constants: book.constants }),
    ...(snapshots.length > 0 && { snapshots: [...snapshots] }),
  };
  const next = Math.max(nextNumber, ...snapshots.map((s) => s.number + 1));
  if (next > 1) manifest.nextSnapshotNumber = next;
  // manifest を先頭に置く（ZIP を開いたときに最初に見える）
  return [{ name: MANIFEST_NAME, data: encoder.encode(JSON.stringify(manifest, null, 2)) }, ...[...blobs].map(([name, packed]) => ({ name: blobPath(name), packed }))];
}

/** ワークブックを .bluut 形式（ZIP）に変換する。履歴の時点も入れる */
export async function writeBluut(source: BluutSource, options: { now?: Date; onProgress?: ZipProgress; cache?: Map<string, PackedBlob> } = {}): Promise<Blob> {
  const known = source.blobs ?? new Map<string, PackedBlob>();
  const book = await packBook(source, known, options.onProgress, options.cache);
  const file = await writeZip(entriesOf(book, source.snapshots ?? [], known, source.nextSnapshotNumber), { ...(options.now && { now: options.now }) });
  // 履歴と独立した直近1回の保存用。現在の内容に含まれない部品は持ち越さない。
  if (options.cache) rememberParts(options.cache, book, known);
  return file;
}

export function rememberParts(cache: Map<string, PackedBlob>, book: PackedBook, known: ReadonlyMap<string, PackedBlob>): void {
  cache.clear();
  let remaining = 64 * 1024 * 1024;
  for (const [hash, part] of book.blobs) {
    if (known.has(hash) || part.body.length > remaining) continue;
    cache.set(hash, part);
    remaining -= part.body.length;
  }
}

/**
 * ワークブックを .bluut 形式に変換する（待たずにその場で。マクロを1手ずつ書き戻すとき）。履歴の時点もそのまま写す。
 * hash は SHA-256 の16進を返す関数。deflate を渡さなければ圧縮せずに入れる（今の読み込みでそのまま開ける）
 */
export function writeBluutSync(
  source: BluutSource,
  options: { now?: Date; hash: (data: Uint8Array) => string; deflate?: (data: Uint8Array) => Uint8Array },
): Uint8Array<ArrayBuffer> {
  const known = source.blobs ?? new Map<string, PackedBlob>();
  const book = packBookSync(source, known, options.hash, options.deflate);
  return writeZipSync(entriesOf(book, source.snapshots ?? [], known, source.nextSnapshotNumber), { ...(options.now && { now: options.now }) });
}

/** 履歴の1つの時点だけを、履歴を含まない .bluut にする（「別のブックとして保存」）。データは圧縮し直さずに入れる */
export async function writeSnapshotFile(snapshot: FileSnapshot, blobs: ReadonlyMap<string, PackedBlob>, options: { now?: Date } = {}): Promise<Blob> {
  const book: PackedBook = { ...(snapshot.scripts && { scripts: snapshot.scripts }), tables: snapshot.tables, constants: snapshot.constants ?? [], blobs: new Map() };
  for (const name of snapshotBlobNames([snapshot])) {
    const blob = blobs.get(name);
    if (!blob) throw new FileFormatError(msg.bluut.snapshotDataMissing);
    book.blobs.set(name, blob);
  }
  return writeZip(entriesOf(book, [], new Map()), options);
}

// ---- 読み込み ----
//
// 式の長さと、テーブル・列・定数の数には、読むときだけの上限を置かない。
// ここで断ると、保存できたファイルを開けなくなるため（1,000列までの上限は、アプリの中で列を足すときだけ。CSV・Excel からはそれより多い列も入る）

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function checkFormat(raw: unknown, where: string): ColumnFormat {
  const f = isObject(raw) ? raw : {};
  const format: ColumnFormat = { ...DEFAULT_FORMAT };
  if ("decimals" in f) {
    if (f.decimals !== null && !isInt(f.decimals, 0, 10)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_decimals));
    format.decimals = f.decimals as number | null;
  }
  if ("thousands" in f) {
    if (typeof f.thousands !== "boolean") throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_thousands));
    format.thousands = f.thousands;
  }
  if ("percent" in f) {
    if (typeof f.percent !== "boolean") throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_percent));
    if (f.percent) format.percent = true;
  }
  if ("exponent" in f) {
    if (typeof f.exponent !== "boolean") throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_exponent));
    if (f.exponent) format.exponent = true;
  }
  if ("bar" in f) {
    if (typeof f.bar !== "boolean") throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_bar));
    if (f.bar) format.bar = true;
  }
  if ("currency" in f) {
    if (typeof f.currency !== "string" || !Object.hasOwn(CURRENCIES, f.currency)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_currency));
    format.currency = f.currency as ColumnFormat["currency"];
  }
  if ("datePattern" in f) {
    if (!isKnownDatePattern(f.datePattern)) {
      throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_dateFormat));
    }
    format.datePattern = f.datePattern as ColumnFormat["datePattern"];
  }
  if ("timePattern" in f) {
    if (!isKnownTimePattern(f.timePattern)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_timeFormat));
    format.timePattern = f.timePattern;
  }
  if ("datetimePattern" in f) {
    if (!isKnownDatetimePattern(f.datetimePattern)) {
      throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_dateTimeFormat));
    }
    format.datetimePattern = f.datetimePattern as NonNullable<ColumnFormat["datetimePattern"]>;
  }
  return upgradeFormat(format);
}

function checkOptions(raw: unknown, where: string): ChoiceOption[] {
  if (!Array.isArray(raw) || raw.length > MAX_CHOICES) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_choices));
  const ids = new Set<number>();
  const labels = new Set<string>();
  return raw.map((o) => {
    if (!isObject(o) || !isInt(o.id, 1, 0xffff) || ids.has(o.id)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_choiceIds));
    if (typeof o.label !== "string" || o.label.trim() === "" || labels.has(o.label)) {
      throw new FileFormatError(msg.bluut.choiceNameEmptyOrDuplicate(where));
    }
    if (typeof o.color !== "string" || !Object.hasOwn(CHOICE_COLORS, o.color)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_choiceColor));
    ids.add(o.id);
    labels.add(o.label);
    return { id: o.id, label: o.label, color: o.color as ChoiceOption["color"] };
  });
}

function checkColumn(raw: unknown, tableName: string, index: number): FileColumn {
  const where = msg.bluut.columnAt(tableName, index + 1);
  if (!isObject(raw)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_definition));
  if (typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_id));
  if (typeof raw.name !== "string" || raw.name.trim() === "") throw new FileFormatError(msg.bluut.columnNameEmpty(where));
  const named = msg.bluut.columnNamed(tableName, raw.name);
  if (!COLUMN_TYPES.includes(raw.type as ColumnMeta["type"])) throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_type));
  const type = raw.type as ColumnMeta["type"];
  const storage = storageFor(type);
  const encoding = raw.encoding as ColumnEncoding;
  if (raw.formula !== undefined && (typeof raw.formula !== "string" || raw.formula.trim() === "")) {
    throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_formula));
  }
  const encodingOk =
    raw.formula !== undefined
      ? encoding === "formula" && type !== "choice"
      : storage === "text"
        ? encoding === "dict" || encoding === "strings"
        : encoding === storage;
  if (!encodingOk) throw new FileFormatError(msg.bluut.encodingMismatch(named));
  if (typeof raw.width !== "number" || !Number.isFinite(raw.width)) throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_width));
  if (raw.hideRepeats !== undefined && typeof raw.hideRepeats !== "boolean") throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_settings));
  if (raw.autoType !== undefined && typeof raw.autoType !== "boolean") throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_settings));
  if (raw.summary !== undefined && !SUMMARY_KINDS.includes(raw.summary as SummaryKind)) throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_summary));
  if (
    raw.summaryFormula !== undefined &&
    (typeof raw.summaryFormula !== "string" || raw.summaryFormula.trim() === "" || raw.summary !== undefined)
  ) {
    throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_summaryFormula));
  }
  const meta: FileColumn = {
    id: raw.id,
    name: raw.name,
    type,
    format: checkFormat(raw.format, named),
    options: type === "choice" ? checkOptions(raw.options, named) : [],
    width: Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, raw.width))),
    encoding,
  };
  if (encoding !== "formula") meta.files = checkFiles(raw.files, encoding, named);
  if (raw.autoType === true) meta.autoType = true;
  if (raw.hideRepeats === true) meta.hideRepeats = true;
  if (typeof raw.formula === "string") meta.formula = raw.formula;
  if (raw.validation !== undefined) {
    const problem = ruleError(raw.validation, meta);
    if (problem) throw new FileFormatError(problem);
    meta.validation = raw.validation as InputRule;
  }
  if (raw.summary !== undefined) meta.summary = raw.summary as SummaryKind;
  if (typeof raw.summaryFormula === "string") meta.summaryFormula = raw.summaryFormula;
  return meta;
}

/** 列データの種類ごとのファイル名。格納形式に必要な種類がそろい、名前が SHA-256 の16進であること */
function checkFiles(raw: unknown, encoding: ColumnEncoding, where: string): Partial<Record<BlobKind, string>> {
  const kinds: BlobKind[] = encoding === "dict" ? ["null", "dict", "bin"] : encoding === "strings" ? ["null", "strings"] : ["null", "bin"];
  if (!isObject(raw)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_files));
  const files: Partial<Record<BlobKind, string>> = {};
  for (const kind of kinds) {
    const name = raw[kind];
    if (typeof name !== "string" || !HASH_PATTERN.test(name)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_files));
    files[kind] = name;
  }
  return files;
}

function fileScripts(value: unknown): BookScripts | undefined {
  try {
    return checkedScripts(value);
  } catch {
    throw new FileFormatError(msg.bookScripts.invalid);
  }
}

function checkManifest(raw: unknown): FileManifest {
  if (!isObject(raw) || raw.format !== FILE_FORMAT) throw new FileFormatError(msg.bluut.notBluut);
  if (typeof raw.version !== "number") throw new FileFormatError(msg.bluut.noVersion);
  if (raw.version > FILE_VERSION) {
    throw new FileFormatError(msg.bluut.newerVersion);
  }
  // 履歴に対応する形式 4 以降を読み込む。
  if (raw.version < HISTORY_VERSION && raw.version >= 1) throw new FileFormatError(msg.bluut.olderVersion);
  if (!isInt(raw.version, HISTORY_VERSION, FILE_VERSION)) throw new FileFormatError(msg.bluut.badVersion(String(raw.version)));
  if (raw.byteOrder !== "little") throw new FileFormatError(msg.bluut.badByteOrder);
  const tables = checkTables(raw.tables);
  const constants = raw.constants === undefined ? [] : checkConstants(raw.constants);
  const snapshots = raw.snapshots === undefined ? [] : checkSnapshots(raw.snapshots);
  const scripts = fileScripts(raw.scripts);
  const states = [{ tables, constants, scripts }, ...snapshots];
  if ((raw.version < FILE_VERSION && states.some(s => s.tables.some(t => t.savedFilters !== undefined))) ||
      (raw.version < GROUP_VERSION && states.some(s => s.tables.some(t => t.group)))) {
    throw new FileFormatError(msg.bluut.badVersion(String(raw.version)));
  }
  if (raw.version < VALIDATION_VERSION) {
    // 形式 4〜6 は履歴も含めて、時刻があれば 6、コードだけなら 5、どちらもなければ 4。
    const hasRule = states.some((s) => s.tables.some((t) => t.columns.some((c) => c.validation !== undefined)));
    const hasTime = states.some((s) => s.tables.some((t) => t.columns.some((c) => c.type === "time")) || s.constants?.some((c) => c.type === "time"));
    if (hasRule || hasTime !== (raw.version === TIME_VERSION)) throw new FileFormatError(msg.bluut.badVersion(String(raw.version)));
    if (!hasTime && states.some((s) => s.scripts) !== (raw.version === SCRIPT_VERSION)) throw new FileFormatError(msg.bookScripts.invalid);
  }
  const next = raw.nextSnapshotNumber;
  if (next !== undefined && (typeof next !== "number" || !Number.isInteger(next) || next < 1)) throw new FileFormatError(msg.bluut.invalid(msg.bluut.snapshots, msg.bluut.field_number));
  return {
    format: FILE_FORMAT,
    version: raw.version,
    ...(scripts && { scripts }),
    byteOrder: "little",
    tables,
    ...(constants.length > 0 && { constants }),
    ...(snapshots.length > 0 && { snapshots }),
    ...(typeof next === "number" && { nextSnapshotNumber: next }),
  };
}

/** 履歴の時点。番号は重ならない */
function checkSnapshots(raw: unknown): FileSnapshot[] {
  if (!Array.isArray(raw)) throw new FileFormatError(msg.bluut.badSnapshotList);
  const numbers = new Set<number>();
  return raw.map((s, i): FileSnapshot => {
    const where = msg.bluut.snapshotAt(i + 1);
    if (!isObject(s)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_definition));
    if (typeof s.number !== "number" || !Number.isInteger(s.number) || s.number < 1 || numbers.has(s.number)) {
      throw new FileFormatError(msg.bluut.invalidOrDuplicate(where, msg.bluut.field_number));
    }
    if (s.memo !== undefined && (typeof s.memo !== "string" || s.memo.length > MAX_SNAPSHOT_MEMO)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_memo));
    if (typeof s.createdAt !== "string" || Number.isNaN(Date.parse(s.createdAt))) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_createdAt));
    if (typeof s.appVersion !== "string") throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_appVersion));
    numbers.add(s.number);
    const scripts = fileScripts(s.scripts);
    const constants = s.constants === undefined ? [] : checkConstants(s.constants);
    return {
      number: s.number,
      ...(scripts && { scripts }),
      ...(typeof s.memo === "string" && s.memo !== "" && { memo: s.memo }),
      createdAt: s.createdAt,
      appVersion: s.appVersion,
      tables: checkTables(s.tables),
      ...(constants.length > 0 && { constants }),
    };
  });
}

function checkTables(raw: unknown): FileTable[] {
  if (!Array.isArray(raw)) throw new FileFormatError(msg.bluut.badTableList);
  const tableIds = new Set<string>();
  const tableNames = new Set<string>();
  const tables = raw.map((t, i): FileTable => {
    if (!isObject(t)) throw new FileFormatError(msg.bluut.invalid(msg.bluut.tableAt(i + 1), msg.bluut.field_definition));
    if (typeof t.id !== "string" || !ID_PATTERN.test(t.id) || tableIds.has(t.id)) {
      throw new FileFormatError(msg.bluut.invalidOrDuplicate(msg.bluut.tableAt(i + 1), msg.bluut.field_id));
    }
    if (typeof t.name !== "string" || t.name.trim() === "" || tableNames.has(t.name)) {
      throw new FileFormatError(msg.bluut.nameEmptyOrDuplicate(msg.bluut.tableAt(i + 1)));
    }
    const name = t.name;
    if (!isInt(t.rowCount, 0, 0xffffffff)) throw new FileFormatError(msg.bluut.invalid(msg.bluut.tableNamed(name), msg.bluut.field_rowCount));
    if (!Array.isArray(t.columns) || t.columns.length === 0) {
      throw new FileFormatError(msg.bluut.noColumns(name));
    }
    const columns = t.columns.map((c, j) => checkColumn(c, name, j));
    const ids = new Set(columns.map((c) => c.id));
    const names = new Set(columns.map((c) => c.name));
    if (ids.size !== columns.length) throw new FileFormatError(msg.bluut.duplicateColumnId(name));
    if (names.size !== columns.length) throw new FileFormatError(msg.bluut.duplicateColumnName(name));
    // 列を削除した後は欠番がある。保存済みの採番位置を戻さず、既存の c番号も再発行しない。
    let nextColumnId = isInt(t.nextColumnId, 1, 0x7fffffff) ? t.nextColumnId : 1;
    for (const id of ids) {
      const n = Number(/^c(\d+)$/.exec(id)?.[1]);
      if (isInt(n, 1, 0x7fffffff)) nextColumnId = Math.max(nextColumnId, n + 1);
    }
    const savedFilters = t.savedFilters;
    if (savedFilters !== undefined && !isSavedFilters(savedFilters)) throw new FileFormatError(msg.filter.invalidPreset);
    const group = t.group;
    if (group !== undefined && (!isGroupSpec(group) || !ID_PATTERN.test(group.sourceId) || group.sourceId === t.id ||
        group.keys.length + group.metrics.length !== columns.length || columns.some(c => c.formula !== undefined) ||
        typeof t.groupStale !== "boolean")) throw new FileFormatError(msg.group.invalid);
    tableIds.add(t.id);
    tableNames.add(name);
    return {
      id: t.id,
      name,
      rowCount: t.rowCount,
      frozenColumns: isInt(t.frozenColumns, 0, columns.length) ? t.frozenColumns : 0,
      ...(t.rowStripes === true && { rowStripes: true }),
      ...(t.columnStripes === true && { columnStripes: true }),
      ...(t.readOnly === true && { readOnly: true }),
      ...(savedFilters !== undefined && { savedFilters: bindSavedChoices(savedFilters, columns) }),
      ...(group !== undefined && { group, groupStale: t.groupStale === true, groupFiltered: t.groupFiltered === true, readOnly: true }),
      nextColumnId,
      columns,
    };
  });
  checkFormulaCapacity(tables);
  return tables;
}

// 数式は値を保存しないため、ZIP のサイズから復元時の配列の大きさを判定できない。
// 現在のブックと各時点は別々に復元する。同時に開く全テーブルで上限を共有する。
function checkFormulaCapacity(tables: readonly FileTable[]): void {
  let bytes = 0;
  for (const table of tables) {
    let bytesPerRow = 0;
    for (const column of table.columns) {
      if (column.encoding !== "formula") continue;
      const storage = storageFor(column.type);
      bytesPerRow += (storage === "text" ? Uint32Array.BYTES_PER_ELEMENT : BYTES[storage]) + 1 / 8;
    }
    if (!bytesPerRow) continue;
    // Column の値と空欄ビットは倍増する。Table.resetOrder は必要な行数だけ確保する。
    const capacity = 2 ** Math.ceil(Math.log2(Math.max(INITIAL_CAPACITY, table.rowCount)));
    bytes += capacity * bytesPerRow + Math.max(INITIAL_ORDER, table.rowCount) * Uint32Array.BYTES_PER_ELEMENT;
    if (bytes > 2 ** 30) throw new FileFormatError(msg.bluut.formulaCapacity);
  }
}

function checkConstants(raw: unknown): FileConstant[] {
  if (!Array.isArray(raw)) throw new FileFormatError(msg.bluut.badConstantList);
  const ids = new Set<string>();
  const names = new Set<string>();
  return raw.map((c, i): FileConstant => {
    const where = msg.bluut.constantAt(i + 1);
    if (!isObject(c)) throw new FileFormatError(msg.bluut.invalid(where, msg.bluut.field_definition));
    if (typeof c.id !== "string" || !ID_PATTERN.test(c.id) || ids.has(c.id)) throw new FileFormatError(msg.bluut.invalidOrDuplicate(where, msg.bluut.field_id));
    if (typeof c.name !== "string" || c.name.trim() === "" || names.has(c.name)) throw new FileFormatError(msg.bluut.nameEmptyOrDuplicate(where));
    const named = msg.bluut.constantNamed(c.name);
    if (!CONSTANT_TYPES.includes(c.type as ConstantType)) throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_type));
    const type = c.type as ConstantType;
    if (c.memo !== undefined && (typeof c.memo !== "string" || c.memo.length > MAX_CONSTANT_MEMO)) throw new FileFormatError(msg.bluut.invalid(named, msg.bluut.field_memo));
    const value = c.value;
    const valueOk =
      value === null ||
      (type === "text" ? typeof value === "string" && value !== "" : typeof value === "number" && Number.isFinite(value) && (type !== "boolean" || value === 0 || value === 1));
    if (!valueOk || (type === "time" && typeof value === "number" && !validTime(value))) throw new FileFormatError(msg.bluut.valueMismatch(named));
    ids.add(c.id);
    names.add(c.name);
    return { id: c.id, name: c.name, type, format: checkFormat(c.format, named), ...(typeof c.memo === "string" && c.memo !== "" && { memo: c.memo }), value: value as number | string | null };
  });
}

/** ファイルの定数を、ブックの定数にする */
export function constantsFromFile(file: readonly FileConstant[]): BookConstant[] {
  return file.map((c) => {
    const constant = makeConstant(c.id, c.name, c.type, c.format, c.memo ?? "");
    constant.data.set(0, c.value);
    return constant;
  });
}

const BYTES: Record<Exclude<Storage, "text">, number> = { f64: 8, i32: 4, u8: 1, u16: 2 };

function typedView(storage: Exclude<Storage, "text">, bytes: Uint8Array) {
  const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
  switch (storage) {
    case "f64":
      return new Float64Array(buffer);
    case "i32":
      return new Int32Array(buffer);
    case "u8":
      return new Uint8Array(buffer);
    case "u16":
      return new Uint16Array(buffer);
  }
}

function parseStrings(bytes: Uint8Array, where: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new FileFormatError(msg.bluut.valuesUnreadable(where));
  }
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) throw new FileFormatError(msg.bluut.valuesNotStrings(where));
  return value as string[];
}

/** 1列を読む。値が型の決まりに合うかも確かめる（手で直したファイルなどで、壊れた値を入れないため） */
async function readColumn(zip: ZipReader, t: FileTable, meta: FileColumn, nullMasks: Map<string, Promise<Uint8Array>>): Promise<Column> {
  const where = msg.bluut.columnNamed(t.name, meta.name);
  const n = t.rowCount;
  // 計算列は空の列にしておき、開いたあとに計算する
  if (meta.encoding === "formula") {
    const data = createColumn(meta.type);
    data.ensureLength(n);
    return data;
  }
  const read = async (kind: BlobKind) => {
    const name = blobPath(meta.files?.[kind] ?? "");
    if (!zip.has(name)) throw new FileFormatError(msg.bluut.dataMissing(where, name));
    return zip.read(name);
  };
  // 空セルの位置が同じ列は同じ圧縮データを使う。loadNullBytes が列ごとに複製する。
  const key = meta.files?.null ?? "";
  const mask = nullMasks.get(key) ?? read("null");
  nullMasks.set(key, mask);
  const nulls = await mask;
  if (nulls.length !== (n + 7) >>> 3) throw new FileFormatError(msg.bluut.nullSizeMismatch(where));
  const isNull = (r: number) => (nulls[r >>> 3]! & (1 << (r & 7))) !== 0;
  const data = createColumn(meta.type);

  if (data instanceof TypedColumn) {
    const storage = meta.encoding as Exclude<Storage, "text">;
    const bytes = await read("bin");
    if (bytes.length !== n * BYTES[storage]) throw new FileFormatError(msg.bluut.valueSizeMismatch(where));
    const values = typedView(storage, bytes);
    if (meta.type === "number" || meta.type === "currency" || meta.type === "datetime") {
      for (let r = 0; r < n; r++) if (!isNull(r) && !Number.isFinite(values[r]!)) throw new FileFormatError(msg.bluut.notNumbers(where));
    } else if (meta.type === "time") {
      for (let r = 0; r < n; r++) if (!isNull(r) && !validTime(values[r]!)) throw new FileFormatError(msg.bluut.valueMismatch(where));
    } else if (meta.type === "boolean") {
      for (let r = 0; r < n; r++) if (!isNull(r) && values[r]! > 1) throw new FileFormatError(msg.bluut.notBooleans(where));
    } else if (meta.type === "choice") {
      const ids = new Set(meta.options.map((o) => o.id));
      for (let r = 0; r < n; r++) if (!isNull(r) && !ids.has(values[r]!)) throw new FileFormatError(msg.bluut.notChoices(where));
    }
    data.loadValues(0, values);
  } else {
    const text = data as TextColumn;
    if (meta.encoding === "strings") {
      const strings = parseStrings(await read("strings"), where);
      if (strings.length !== n) throw new FileFormatError(msg.bluut.countMismatch(where));
      text.loadPlain(0, strings);
    } else {
      const dict = parseStrings(await read("dict"), where);
      if (dict.length === 0) dict.push("");
      const bytes = await read("bin");
      if (bytes.length !== n * 4) throw new FileFormatError(msg.bluut.valueSizeMismatch(where));
      const codes = typedView("i32", bytes);
      const u = new Uint32Array(codes.buffer);
      for (let r = 0; r < n; r++) if (u[r]! >= dict.length) throw new FileFormatError(msg.bluut.notInDictionary(where));
      text.loadDictionary(dict);
      text.loadCodes(0, u);
    }
  }
  data.loadNullBytes(0, nulls);
  data.ensureLength(n);
  return data;
}

/** .bluut を読み、ワークブックのデータをそれで置き換える */
/** onProgress には、読み終えた列の数と列の数を渡す */
export async function readBluutInto(wb: Workbook, file: Blob, onProgress?: ZipProgress): Promise<void> {
  if (!LITTLE_ENDIAN) throw new FileFormatError(msg.bluut.cantOpenEndian);
  let zip: ZipReader;
  try {
    zip = await ZipReader.open(file);
  } catch (e) {
    throw new FileFormatError(e instanceof ZipError ? msg.bluut.unreadableAsBluut(e.message) : msg.bluut.unreadable);
  }
  if (!zip.has(MANIFEST_NAME)) throw new FileFormatError(msg.bluut.noManifest);
  try {
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await zip.read(MANIFEST_NAME)));
    } catch (e) {
      if (e instanceof ZipError) throw e;
      throw new FileFormatError(msg.bluut.manifestNotJson);
    }
    const manifest = checkManifest(raw);
    const tables: Table[] = [];
    const columnCount = manifest.tables.reduce((n, t) => n + t.columns.length, 0);
    let columnsRead = 0;
    for (const t of manifest.tables) {
      const table = new Table(t.id, t.name);
      table.frozenColumns = t.frozenColumns;
      table.rowStripes = t.rowStripes === true;
      table.columnStripes = t.columnStripes === true;
      table.readOnly = t.readOnly === true;
      table.savedFilters = t.savedFilters ?? [];
      if (t.group) {
        table.group = t.group;
        table.groupStale = t.groupStale === true;
        table.groupFiltered = t.groupFiltered === true;
      }
      table.nextColumnId = t.nextColumnId;
      const nullMasks = new Map<string, Promise<Uint8Array>>();
      // 圧縮された列の読み出しを重ねる。大きな列を同時に展開し過ぎないよう最大4列に絞る。
      for (let i = 0; i < t.columns.length;) {
        let end = i;
        let bytes = 0;
        while (end < t.columns.length && end - i < 4) {
          const files = t.columns[end]!.files ?? {};
          const size = Object.values(files).reduce((sum, hash) => sum + zip.uncompressedSize(blobPath(hash)), 0);
          if (end > i && bytes + size > 24 * 1024 * 1024) break;
          bytes += size;
          end++;
        }
        const columns = await Promise.allSettled(t.columns.slice(i, end).map(async (meta) => {
          const { encoding: _, files: _files, ...columnMeta } = meta;
          return { meta: columnMeta, data: await readColumn(zip, t, meta, nullMasks) };
        }));
        i = end;
        for (const column of columns) {
          // 展開の完了順にかかわらず列順と最初に報告するエラーを保つ。
          if (column.status === "rejected") throw column.reason;
          table.columns.push(column.value);
          onProgress?.(++columnsRead, columnCount);
        }
      }
      table.resetOrder(t.rowCount);
      tables.push(table);
    }
    // 履歴の時点：データは表に読み込まず、圧縮したままメモリに持つ（上書き保存すると、元のファイルからは読めなくなるため）。
    // ワークブックを書き換える前に読み切る（途中で失敗しても、今のブックはそのまま）
    const snapshots = manifest.snapshots ?? [];
    const blobs = new Map<string, PackedBlob>();
    for (const name of snapshotBlobNames(snapshots)) {
      if (!zip.has(blobPath(name))) throw new FileFormatError(msg.bluut.dataMissing(msg.bluut.snapshots, blobPath(name)));
      blobs.set(name, await zip.readPacked(blobPath(name)));
    }
    const source = manifest.scripts?.functions;
    const functions = source?.trim() ? await import("../../formula/custom")
      .then(({ compileFunctions }) => compileFunctions(source))
      .catch((e: unknown) => { throw new FileFormatError(e instanceof Error ? e.message : msg.bookScripts.invalid); }) : undefined;
    wb.tables = tables;
    wb.installScripts(manifest.scripts, functions);
    // 元表の削除後に同じ ID を再発行すると、無関係な表で更新されてしまう。
    const nextId = (id: string) => {
      const n = Number(/^t(\d+)$/.exec(id)?.[1] ?? 0);
      return Number.isSafeInteger(n + 1) ? n + 1 : 1;
    };
    wb.nextTableId = tables.reduce((n, t) => Math.max(n, nextId(t.id), nextId(t.group?.sourceId ?? "")), 1);
    wb.constants = constantsFromFile(manifest.constants ?? []);
    wb.nextConstantId = wb.constants.reduce((n, c) => Math.max(n, Number(/^k(\d+)$/.exec(c.meta.id)?.[1] ?? 0) + 1), 1);
    wb.snapshots = snapshots;
    wb.blobs = blobs;
    wb.nextSnapshotNumber = Math.max(manifest.nextSnapshotNumber ?? 1, ...snapshots.map((s) => s.number + 1));
    wb.history.clear();
  } catch (e) {
    if (e instanceof ZipError) throw new FileFormatError(msg.bluut.broken(e.message));
    throw e;
  }
}
