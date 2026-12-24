import { type FunctionSignature } from "./functionInfo";
// 画面側と Worker のあいだでやり取りするメッセージの型。
// 両側から import されるので、DOM にも Worker 固有の API にも依存しない。

import { COLUMN_TYPES, type InputRule, type ChoiceOption, type ColumnFormat, type ColumnMeta, type ColumnType, type CurrencyCode, type SummaryKind } from "./schema";
import type { SortKey } from "./sortKeys";
import type { Locale } from "./i18n";
import { msg } from "./i18n";
import type { RecoveryMeta } from "./recovery";
import type { GroupSpec } from "./group";

export type { ColumnType } from "./schema";

export const ENGINE_PROTOCOL_VERSION = 75;

export const CSV_ENCODINGS = {
  "utf-8": "UTF-8",
  shift_jis: "Shift_JIS",
  "windows-1252": "Windows-1252",
  gbk: "GBK",
  "euc-kr": "EUC-KR",
} as const;
export type CsvFileEncoding = keyof typeof CSV_ENCODINGS;

// ---- 絞り込み ----

export const RELATIVE_PERIODS = ["today", "yesterday", "thisWeek", "lastWeek", "thisMonth", "lastMonth", "thisYear", "lastYear", "last7", "last30"] as const;
export type RelativePeriod = typeof RELATIVE_PERIODS[number];

/**
 * 1つの列の絞り込みの条件。文字は編集用の文字（数値は 1200、日付は 2026-12-06、選択肢は名前、真偽値は TRUE / FALSE）
 * - contains・notContains・equals・notEquals・startsWith・endsWith：テキストの列。大文字・小文字、全角・半角は区別しない（検索と同じ）。含まないは空のセルも見せる
 * - relative：日付・日時の列。適用した日の現地日付を基準とする
 * - eq・ne・gt・gte・lt・lte・outside：数値・通貨の比較と範囲外の判定
 * - range：数値・通貨・日付・日時の列。min 以上 max 以下（"" なら端なし）。空のセルは見せない
 * - values：テキスト・選択肢・真偽値・日付・日時の列。日時は日単位で比べる。values のどれかと同じ値の行（empty なら空のセルも）
 * - empty・notEmpty：すべての型
 * - edgeSpace：テキストの列。先頭か末尾に空白（半角・全角の空白、タブ、改行）がある値。空白だけの値も入る
 * - duplicated：すべての型。ほかの列の条件を通った行の中で、同じ値がほかの行にもある行。空のセルは入らない
 */
export type FilterCondition =
  | { kind: "startsWith" | "endsWith" | "notEquals" | "regex"; text: string }
  | { kind: "eq" | "ne" | "gt" | "gte" | "lt" | "lte"; value: string }
  | { kind: "outside"; min: string; max: string }
  | { kind: "relative"; period: RelativePeriod }
  | { kind: "contains" | "notContains" | "equals"; text: string }
  | { kind: "range"; min: string; max: string }
  /** 選択肢は表示名と同じ順のIDで照合する。null は削除済み、または旧記録で名前が見つからない選択肢。 */
  | { kind: "values"; values: string[]; empty: boolean; choiceIds?: (number | null)[] }
  | { kind: "empty" }
  | { kind: "notEmpty" }
  /** 計算列の、計算できない行（赤い印のある行） */
  | { kind: "formulaErrors" }
  | { kind: "validationErrors" }
  | { kind: "edgeSpace" }
  | { kind: "duplicated" };

/**
 * 健康診断の、1つの列の数。見えている行だけを数える。対象でない欄は null
 * - errors：計算列だけ
 * - duplicated：同じ値がほかの行にもある行の数（1件目も数える。空のセルは数えない）
 * - filtered：この列がすでに絞り込まれている（数は見せるが、押しても絞り込めない）
 */
export type DataCheckColumn = {
  columnId: string;
  empty: number;
  /** テキストの先頭か末尾に空白がある行。ほかの型は null */
  edgeSpace: number | null;
  duplicated: number;
  errors: number | null;
  violations?: number | null;
  filtered: boolean;
};

/** 健康診断の子 Worker。表示中の空でない値を受け取り、重複に該当する行数を返す。 */
export type DuplicateValues = Float64Array<ArrayBuffer>;
export type DuplicateCount = number;

export type SortRun = Float64Array<ArrayBuffer>;
export type SortPositions = Uint32Array<ArrayBuffer>;

export type SearchTask = {
  matchMode?: MatchMode;
  columns: { col: number; meta: ColumnMeta; values: Float64Array<ArrayBuffer>; needle: string }[];
  width: number;
  first: number;
};
export type SearchHits = Float64Array<ArrayBuffer>;

export type FormulaTask = {
  source: string;
  today: number;
  inputs: {
    meta: ColumnMeta;
    values: Float64Array | Int32Array | Uint8Array | Uint16Array;
    nulls: Uint8Array;
  }[];
};
export type FormulaValues = Float64Array<ArrayBuffer>;

export type DataCheckStatusResult = {
  status: "normal" | "warning" | "error" | "incomplete" | "stopped";
  /** 表示行に該当する項目がある列だけを、0始まりの列位置で返す。 */
  columns: Record<number, Array<"empty" | "edgeSpace" | "formula" | "validation">>;
};

/** 健康診断の結果。rows：調べた行の数。filtered：絞り込み中で、見えている行だけを調べた */
export type DataCheckResult =
  | { status: "done"; rows: number; filtered: boolean; columns: DataCheckColumn[] }
  /** 途中でやめた（窓を閉じた・表が変わった） */
  | { status: "stopped" };

export type ColumnFilter = { columnId: string; condition: FilterCondition };

/** テキストの一覧に出す異なる値の数の上限。空のセルは数えない */
export const MAX_FILTER_VALUES = 1000;

/** 列の違う値と、それぞれの行数（絞り込む前の全部の行で数える）。日付・日時は日ごとに古い順、テキストは件数の多い順 */
export type FilterValuesResult =
  | { ok: true; values: { value: string; count: number }[]; empty: number }
  /** 違う値が多すぎる（MAX_FILTER_VALUES を超える）か、値の一覧で絞り込めない型 */
  | { ok: false };

export type SavedFilter = { name: string; filters: ColumnFilter[]; groups: ColumnFilter[][] };

export type FilterInfo = {
  groups?: ColumnFilter[][];
  name?: string;
  /** 列ごとの条件（すべて満たす行を見せる） */
  conditions: ColumnFilter[];
  /** 絞り込む前の行数 */
  totalRows: number;
  /** 絞り込んだあとに値を直した・足した行のうち、条件に合わないのに見せている行の数 */
  stale: number;
  /** 列を消した・型を変えたなどで条件が外れ、まだ絞り込み直していない */
  outdated: boolean;
  /** 絞り込み直すたびに増える番号（画面は、変わったら取り置いた行を捨てて取り直す） */
  version: number;
};

export type ColumnWidth = { columnId: string; width: number };

/** 集計行の1列分の結果 */
export type SummaryResult = {
  /** 表示用の文字（集計する値がなければ空） */
  text: string;
  /** 計算列の計算できない行を除いた数（0 ならない） */
  excluded?: number;
  /** 集計の式が計算できない理由（あれば text は空） */
  error?: string;
};

export type TableInfo = {
  group?: GroupSpec;
  groupStale?: boolean;
  groupFiltered?: boolean;
  id: string;
  name: string;
  /** 見えている行の数（絞り込み中は条件に合う行だけ。絞り込む前の行数は filter.totalRows） */
  rowCount: number;
  /** 左から何列を固定するか */
  frozenColumns: number;
  /** 読み取り専用か（値・行・列を変える操作を止める） */
  readOnly: boolean;
  /** 1行おき（見えている並びで）・1列おきに薄い色を付けるか */
  rowStripes: boolean;
  columnStripes: boolean;
  /** 表の下の集計行（いつも出す）の、集計を選んだ列の結果（列の id → 結果） */
  summary: Record<string, SummaryResult>;
  columns: ColumnMeta[];
  /** 型がまだ決まっていない列（autoType で、値が1つもない列）の id */
  undecided: string[];
  /** 各列に値があるか。絞り込みで隠れた行も含め、列名は含めない */
  columnHasValues: boolean[];
  /** セル編集・貼り付け直後に、再検査を待たず表示できる診断結果。 */
  cachedChecks?: { issues: DataCheckStatusResult["columns"]; duplicates: number[] };
  /**
   * 見えている行のうち、値の入っている最後の行まで（その下は空の行だけ）。これより下の行は、
   * 表の下の空の行と同じに見えるので消せない
   */
  dataRows: number;
  /** 絞り込みで隠れた行も含め、値のあるセルが1つでもあるか */
  hasValues: boolean;
  /** 空の列（値がなく名前も型も作ったときのまま）でない最後の列まで。これより右の列は消せない */
  dataColumns: number;
  /** 最後に並べ替えた列と向き（複数の列で並べ替えたなら、その順）。そのあと値・行・列が変わって、並んでいると言えなくなったらない */
  sorted?: SortKey[];
  /** 絞り込み中なら、その条件と行数。絞り込んでいなければない */
  filter?: FilterInfo;
  savedFilters?: SavedFilter[];
  /** 計算列のうち、計算できない行がある列の id と、その行の数（絞り込みで隠れた行も数える） */
  formulaErrors?: Record<string, number>;
  /** 入力規則の違反セル数。非表示行も含む。 */
  violations?: Record<string, number>;
  validationIncomplete?: boolean;
  /**
   * この情報を作った順の番号（あとで作ったものほど大きい）。画面には、編集の返事と React の再描画の
   * 2つの道で届くので、古い情報があとから届いても新しい情報を上書きしないよう見分けるのに使う
   */
  revision: number;
};

/** 操作のたびに返す、ワークブック全体の状態 */
/** 定数に使える型（選択肢は使わない） */
export type ConstantType = Exclude<ColumnType, "choice">;

export const CONSTANT_TYPES: readonly ConstantType[] = COLUMN_TYPES.filter((type) => type !== "choice");

/** ブックの定数（税率など、ブックに1つだけある値。数式では {名前} で使う） */
export type ConstantInfo = {
  /** 追加直後でまだ編集していない定数 */
  untouched?: boolean;
  id: string;
  name: string;
  type: ConstantType;
  currency: CurrencyCode;
  /** 数値の定数を % で見せる */
  percent: boolean;
  /** 入力欄に出す形の値（空なら ""） */
  value: string;
  /** 一覧に出す形の値（空なら ""） */
  display: string;
  memo: string;
  /** この定数を使っている計算列（「テーブル名」の「列名」の形） */
  usedBy: string[];
};

/** 定数の変更（渡したものだけ変える）。value は入力した文字（"" で空にする） */
export type ConstantChanges = { name?: string; type?: ConstantType; currency?: CurrencyCode; percent?: boolean; value?: string; memo?: string };

/** 履歴の時点のメモの長さの上限 */
export const MAX_SNAPSHOT_MEMO = 100;

/**
 * 履歴の時点。number は 1 からの通し番号で、時点を消しても変えず、使い回さない。
 * memo は空でもよい。createdAt は残した日時（ISO 8601）、appVersion は残した Bluut のバージョン
 */
export type SnapshotInfo = { number: number; memo: string; createdAt: string; appVersion: string };

export type MacroResume = boolean | "over" | "into" | "out";
export type MacroValue = {
  value: string;
  kind?: "string" | "number" | "boolean" | "undefined" | "null" | "array" | "object" | "opaque";
  children?: MacroVariable[];
  truncated?: boolean;
  length?: number;
};
export type MacroVariable = MacroValue & { name: string };
export type MacroRunMode = "test" | "workbook";
export type MacroPause = {
  log: string;
  line: number;
  variables: MacroVariable[];
  /** 停止中の関数から呼び出し元へ順に、停止行と各呼び出し行を示す。 */
  stack?: { name: string; line: number }[];
};
// 下書きは実行時だけ渡し、保存済みの同名マクロと区別する。
export type MacroTarget = ({ name: string } | { source: string }) & { entry?: string };
export type BookScripts = { functions: string; macros: { name: string; source: string }[] };

export type WorkbookInfo = {
  scripts?: BookScripts;
  /** 現在のブックで検査を通った関数の呼び出し例。 */
  functionSignatures?: FunctionSignature[];
  /** 履歴の時点だけに残るコードも含む */
  hasScripts?: boolean;
  tables: TableInfo[];
  constants: ConstantInfo[];
  /** 履歴の時点（古い順） */
  snapshots: SnapshotInfo[];
  /** 履歴が参照するデータの大きさ（圧縮したバイト数。今の状態と同じ内容は数えない）。ファイルに足される大きさの目安 */
  snapshotBytes: number;
  /** 容量によって古い操作を除いた直後に戻せる件数。 */
  capacityDrop?: number;
  undoLabel: string | null;
  redoLabel: string | null;
  /** ブックのすべてが空（値がなく、テーブル名・列名・型も作ったときのまま）。保存するものがない */
  blank: boolean;
};

/** これより行の多いテーブルは、テーブルごとコピーする前に、重くなることを知らせる */
export const TABLE_COPY_WARN_ROWS = 100_000;

/** ブックのすべてが空のとき、保存・ダウンロードしない理由 */
export const nothingToSave = (): string => msg.engineCommon.nothingToSave;

/** 一度に取得できる行数の上限 */
export const MAX_ROWS_PER_REQUEST = 10_000;
/** セル範囲のコピー・切り取り・貼り付けで、これを超える場合は実行前に確認する。 */
export const CLIPBOARD_CONFIRM_CELLS = 2_500_000;

// ---- CSV の読み込み ----

export type PreviewColumn = Pick<ColumnMeta, "choiceInference"> & {
  name: string;
  type: ColumnType;
  format: ColumnFormat;
  options: ChoiceOption[];
  /** 見本の値（先頭のいくつか） */
  samples: string[];
  /** 年のない日付（12/5）があるため、日付にせずテキストにした */
  yearless?: true;
  /** 通貨が1つに決まらない記号（¥・$）から、円・米ドルとして読んだ */
  assumedCurrency?: true;
};

export type ImportColumnSpec = Pick<ColumnMeta, "type" | "choiceInference"> & { format?: ColumnFormat; options?: ChoiceOption[] };

export type ImportFailure = {
  columnName: string;
  type: ColumnType;
  count: number;
  /** 例（row は表の行番号、1 から） */
  examples: { row: number; value: string }[];
};

// ---- 編集 ----

/** 数式を確かめた結果。replaced は数式の結果で置き換わる値のある行の数。at は正しくないところ（何文字目か、0から） */
export type FormulaPreview = { ok: true; typeLabel: string; replaced: number } | { ok: false; message: string; at: number | null };

export type EditResult =
  | { ok: true; workbook: WorkbookInfo }
  | { ok: false; message: string; notInChoices?: boolean; cancelled?: true };

/** セルの入力の結果。成功したら、そのセルの表示用の文字列も返す（取り直しを待たずに描けるように） */
export type SetCellResult =
  | { ok: true; workbook: WorkbookInfo; display: string; typeNotice: string | null }
  | { ok: false; message: string; notInChoices?: boolean };

export type PasteResult = {
  workbook: WorkbookInfo;
  applied: number;
  /** 型に合わず入力しなかったセルの数 */
  rejected: number;
  firstError: string | null;
  /** テキストが10万字を超えるため入力しなかったセルの数と、最初のセルの場所と文字数（「3行目の「メモ」：123,456字」） */
  tooLong: number;
  firstTooLong: string | null;
  rowsAdded: number;
  columnsAdded: number;
  /** 型を値から決めた列の知らせ（なければ null） */
  typeNotice: string | null;
};

export type ColumnChanges = {
  validation?: InputRule | null;
  name?: string;
  format?: ColumnFormat;
  width?: number;
  options?: ChoiceOption[];
  hideRepeats?: boolean;
  /** 集計行に出す集計。null で出さない */
  summary?: SummaryKind | null;
};

export type TypeChangePreview = {
  /** 変換できず空値になる行の数 */
  failures: number;
  examples: { row: number; value: string }[];
  /** 日時を日付にするとき、時刻が 0:00 でなく、時刻が消える行の数 */
  timesDropped: number;
  /** 日時を時刻に変えると日付が消える行数 */
  datesDropped: number;
  /** テキストを数値・通貨にするとき、桁が多いため丸める行の数（小数10桁、合わせて15桁まで） */
  rounded: number;
};

/** 今日の日付・今の日時の文字。datetimeMs はミリ秒まで（表示の形がミリ秒まで見せる日時の列に入れる） */
export type NowText = { date: string; datetime: string; datetimeMs: string };

/** 日時の列に入れる今の日時の文字：表示の形がミリ秒まで見せる列ならミリ秒まで、ほかは秒まで（見えない桁を足さないように） */
export function nowFor(format: ColumnFormat, now: NowText): string {
  return format.datetimePattern?.endsWith(".SSS") ? now.datetimeMs : now.datetime;
}

export function nowTimeFor(format: ColumnFormat, now: NowText): string {
  return (format.timePattern === "HH:mm:ss.SSS" ? now.datetimeMs : now.datetime).slice(11);
}

export type CellRange = { rowStart: number; rowEnd: number; colStart: number; colEnd: number }; // 終わりは含まない

// ---- ブック ----

/** 開いているブック。名前は開いたファイル・保存したファイルの名前（拡張子を除く）。新しいブックは「Book」 */
/** named：名前が付いているか（ファイルを開いた・保存した・ダウンロードの前に名前を付けた）。新しいブックは false で、ヘッダーに名前を出さない */
export type BookInfo = { name: string; named: boolean };

/** 手元のファイルに保存できる形式 */
export type FileFormat = "bluut" | "xlsx" | "csv" | "tsv";

/** Excel 形式に書き出すとき、Excel の決まりに合わせて変えた名前 */
export type RenamedName = { kind: "sheet" | "table"; from: string; to: string };

/**
 * saved：保存したときのまま、unsaved：保存していない変更がある、
 * viewUnsaved：見た目の設定（列幅・グループ化・列の固定・縞）だけを変えた。閉じるときの確認は出さない
 */
export type SaveStatus = "saved" | "unsaved" | "viewUnsaved";

// ---- 検索と置換 ----

/** 探す文字と探し方。照らし合わせるのは編集用の文字（数値は 1200、日付は 2026-12-06）。大文字・小文字、全角・半角は区別しない */
export type FindQuery = { query: string; regex: boolean; matchMode?: MatchMode };
export type MatchMode = "contains" | "prefix" | "suffix" | "exact";

/** 見つけたセルの数の上限（超えたら「10万件以上」と出す） */
export const MAX_FIND_RESULTS = 100_000;

/**
 * 検索で、最初の1件を先に知らせるときの起点（表示順の行と、左から何列目か）。after なら起点のセルは含めない。
 * エンジンは起点から下へ（端まで行ったら上から）探し、最初に見つけたセルを kind: "partial" で先に送る（表全体を探し終えるのを待たずに選べるように）
 */
export type FindFrom = { row: number; col: number; after?: boolean };

/** 探している途中で先に送る、起点から最初に見つけたセル */
export type FindFirst = { row: number; col: number };

export type FindResult =
  /** rows・cols：見つけたセルの行（表示順）と列（左から何列目か）。行の順、同じ行では列の順 */
  | { status: "done"; rows: Uint32Array; cols: Uint32Array; total: number; capped: boolean }
  /** 探す文字の誤り（正規表現の書き間違い・危ない形）や、時間がかかりすぎて止めたとき */
  | { status: "error"; message: string }
  /** 新しい検索が来た、または探している途中で表が変わったので、やめた */
  | { status: "stopped" };

type ReplaceCounts = {
  ok: true;
  applied: number;
  rejected: number;
  firstError: string | null;
  tooLong: number;
  firstTooLong: string | null;
};
type ReplaceFailure = { ok: false; message: string; cancelled?: true };

export type ReplaceResult = (ReplaceCounts & { workbook: WorkbookInfo }) | ReplaceFailure;
export type ReplacePreviewResult =
  | (ReplaceCounts & {
      /** 行は絞り込み前の並び、列は左から。どちらも0始まり。 */
      examples: { row: number; col: number; before: string; after: string }[];
    })
  | ReplaceFailure;

export type DuplicatePreview = {
  duplicates: number;
  remaining: number;
  examples: { kept: number; removed: number; values: string[] }[];
};

export type EngineRequestBody =
  | { type: "ping" }
  | { type: "setKeepBlankRows"; enabled: boolean }
  | { type: "setAutoColors"; enabled: boolean }
  /** 表示言語を変える（エラーなどの文言。src/shared/i18n） */
  | { type: "setLocale"; locale: Locale }
  | { type: "open" }
  /** CSV を新しいブックとして開く（型は値から推測する） */
  /** truncateLongText：10万字を超えるセルを切り詰めて開く（needTruncate が返ってきて、利用者が選んだとき） */
  | { type: "openCsv"; encoding?: CsvFileEncoding; inferChoices?: boolean; file: Blob; fileName: string; truncateLongText?: boolean }
  /** 既存ブックへまとめて追加。選択テーブルがない場合は末尾に置く。 */
  | {
      type: "importFiles"; encodings?: (CsvFileEncoding | null)[]; files: File[]; afterTableId: string | null;
      inferChoices: boolean; truncateLongText?: boolean;
      /** textColumns は型がそろわず、テキストにすることを利用者が承認した列名。 */
      combine?: { source: boolean; textColumns: string[] };
    }
  /** Excel 形式（.xlsx・.xlsm・.xls）を新しいブックとして開く。シートごとにテーブルにする（truncateLongText は openCsv と同じ） */
  | { type: "openExcel"; inferChoices?: boolean; file: Blob; fileName: string; truncateLongText?: boolean }
  | { type: "getRows"; tableId: string; start: number; count: number }
  | { type: "getEditText"; tableId: string; row: number; columnId: string }
  | { type: "createTable" }
  /** row が行数と同じなら新しい行に、columnId が null なら右端の新しい列に入力する */
  | { type: "setCell"; tableId: string; row: number; columnId: string | null; input: string; addChoice?: boolean }
  | { type: "pasteCells"; inferChoices?: boolean; confirmed?: boolean; tableId: string; row: number; col: number; values: string[][] }
  /** 範囲に今日の日付か今の日時を入れる。値は画面側の時計で作る（date：2026-12-06、datetime：2026-12-06 14:30:05） */
  | { type: "insertNow"; tableId: string; range: CellRange; kind: "date" | "datetime"; now: NowText }
  | { type: "clearCells"; cutVersion?: number; tableId: string; range: CellRange }
  | { type: "trimEdgeSpace"; tableId: string; columnId: string }
  | { type: "previewSplitColumn"; tableId: string; columnId: string; separator: string }
  | { type: "splitColumn"; tableId: string; columnId: string; separator: string; version: number }
  | { type: "canDecodeUrls"; tableId: string; range: CellRange }
  | { type: "decodeUrls"; tableId: string; range: CellRange }
  /** 選択範囲内の空欄だけを、同じ列の直近の上の値で埋める */
  | { type: "fillBlanks"; tableId: string; range: CellRange }
  /** 選んだ範囲の値の続きを、その下から最後の行まで入れる。値のあるセルがあれば、overwrite でなければ数だけ返す */
  | { type: "fillDown"; tableId: string; range: CellRange; overwrite?: boolean }
  | { type: "copyCells"; confirmed?: boolean; tableId: string; range: CellRange }
  /** 見えている at 行目の前に空の行を1行だけ足す（何行もまとめて足す道は作らない。空の行に値はないので） */
  | { type: "addRows"; tableId: string; at: number }
  | { type: "promoteHeaders"; tableId: string }
  | { type: "deleteRows"; tableId: string; start: number; end: number }
  /** 1列の値でテーブル全体の行を並べ替える（その時の1回だけ） */
  | { type: "sortRows"; tableId: string; keys: SortKey[] }
  /** テーブル全体で空セル以外の値に重複がある列の位置（0始まり）。計算列も含む */
  | { type: "duplicateColumns"; tableId: string }
  /** 入力列ごとに、その列だけで重複を削除した場合の削除行数。完全な空行も比較する */
  | { type: "duplicateCounts"; tableId: string }
  /** 指定列の値がすべて同じ行の数と残る行の数。絞り込みによらず、全行を比較する */
  | { type: "countDuplicates"; tableId: string; columnIds: string[] }
  /** 重複している行を消す（今の並びで一番上の行を残す） */
  | { type: "removeDuplicates"; tableId: string; columnIds: string[] }
  /** at 列目の前に空の列を1列だけ足す */
  | { type: "addColumns"; tableId: string; at: number }
  | { type: "deleteColumns"; tableId: string; columnIds: string[] }
  /** 左から start 番目から count 列を、ほかの列のあいだの to 番目へ移す（移す列を除いて数えた位置） */
  | { type: "moveColumns"; tableId: string; start: number; count: number; to: number }
  | { type: "previewValidation"; tableId: string; columnId: string; validation: InputRule }
  | { type: "updateColumn"; tableId: string; columnId: string; changes: ColumnChanges }
  /** 列の中で、見た目の幅が広そうな値（幅を列名と値に合わせるときに、画面側で測る） */
  | { type: "widestTexts"; tableId: string; columnId: string }
  /** 列の幅をまとめて変える（なくなった列は飛ばす） */
  | { type: "setImportWidths"; tables: { tableId: string; widths: ColumnWidth[] }[] }
  | { type: "setEditedWidths"; tableId: string; revision: number; widths: ColumnWidth[] }
  | { type: "setColumnWidths"; tableId: string; widths: ColumnWidth[] }
  | { type: "countChoiceUse"; tableId: string; columnId: string; optionId: number }
  /** 列の、選べる集計すべての結果（集計の一覧に、選んだら出る値を並べるため。絞り込み中は見えている行だけ） */
  | { type: "selectionSummary"; tableId: string; columnId: string; rowStart: number; rowEnd: number }
  | { type: "groupDetails"; tableId: string; row: number; start: number }
  | { type: "previewGroup"; spec: GroupSpec }
  | { type: "applyGroup"; spec: GroupSpec; targetId?: string }
  | { type: "detachGroup"; tableId: string }
  | { type: "summaryPreview"; tableId: string; columnId: string }
  | { type: "previewTypeChange"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "changeType"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "previewFormula"; tableId: string; columnId: string; formula: string }
  | { type: "setFormula"; tableId: string; columnId: string; formula: string | null }
  /** 集計行の集計を式で書く（formula が null なら式をやめる） */
  | { type: "previewSummaryFormula"; tableId: string; columnId: string; formula: string }
  | { type: "setSummaryFormula"; tableId: string; columnId: string; formula: string | null }
  /** 定数を1つ足す（名前は「定数N」、型は数値、値は空） */
  | { type: "addConstant" }
  | { type: "updateConstant"; constantId: string; changes: ConstantChanges }
  /** 定数を消す（計算列で使っていれば消さずに理由を返す） */
  | { type: "deleteConstant"; constantId: string }
  | { type: "setScripts"; scripts: BookScripts; expectedMacros?: BookScripts["macros"] }
  | ({ type: "runMacro"; mode: MacroRunMode; expectedMacros?: BookScripts["macros"]; debug?: { lines: number[]; port: MessagePort; step?: boolean } } & MacroTarget)
  | { type: "setFrozen"; tableId: string; count: number }
  /** 行・列の縞模様のオン・オフ（渡した方だけ変える。見た目だけの設定） */
  | { type: "setStripes"; tableId: string; rows?: boolean; columns?: boolean }
  | { type: "setReadOnly"; tableId: string; on: boolean }
  | { type: "renameTable"; tableId: string; name: string }
  | { type: "deleteTable"; tableIds: string[] }
  | { type: "duplicateTable"; tableId: string }
  /** テーブルの並びを変える。to はほかのテーブルのあいだの位置（移すテーブルを除いて数える） */
  | { type: "moveTable"; tableId: string; to: number }
  /** テーブルをまるごとクリップボードの形（タブ区切りのテキストと HTML）にする */
  | { type: "copyTable"; tableId: string }
  /**
   * クリップボードの内容をテーブルとして、afterTableId のすぐ下に貼る。
   * html に Bluut のテーブルが入っていればそれを、なければ text を表（1行目は列名、型は値から決める）として読む
   */
  | { type: "pasteTable"; inferChoices?: boolean; afterTableId: string | null; html: string; text: string; truncateLongText?: boolean }
  | { type: "newBook" }
  | { type: "recordRecovery"; key: string; meta: RecoveryMeta }
  | { type: "restoreRecovery"; key: string; previous: boolean }
  /** 今のブックをBluut 形式（.bluut）に変換する */
  | { type: "saveFile" }
  /** 今の状態を、メモを添えて履歴に残す。appVersion は残した Bluut のバージョン */
  | { type: "addSnapshot"; memo: string; appVersion: string }
  | { type: "setSnapshotMemo"; snapshotNumber: number; memo: string }
  | { type: "deleteSnapshot"; snapshotNumber: number }
  /** 履歴の1つの時点だけを、履歴を含まない .bluut に変換する（別のブックとして保存） */
  | { type: "snapshotFile"; snapshotNumber: number }
  /** 今の状態だけを、履歴を含まない .bluut に変換する（履歴を含めずにコピーを保存） */
  | { type: "copyWithoutHistory" }
  /**
   * 手元のファイルに保存するためのデータを作る（形式は保存先のファイルの拡張子）。CSV・TSV はテーブルが1つのときだけ。
   * 画面側がファイルに書けたら、保存ごとの revision を付けて fileSaved を送る。中止・失敗時は discardSave で解放する
   */
  | { type: "fileContent"; format: FileFormat }
  | { type: "discardSave"; revision: number }
  /** 手元のファイルに保存できた。revision のときの内容を「保存したとき」とし、ブックの名前を name にする（以後はファイルのブック） */
  | { type: "fileSaved"; revision: number; name: string; keepBlanks?: boolean }
  /** ダウンロードの前に、使う人が入力した名前をブックに付ける */
  | { type: "setBookName"; name: string }
  /** 値だけを書き出したときに数式エラーが空欄になる行数。tableId 省略時はブック全体 */
  | { type: "exportErrorRows"; tableId?: string }
  /** テーブル1つを CSV（UTF-8・BOM 付き）にする。値は書式を付けない元の値 */
  /** delimiter が "\t" なら TSV（.tsv）にする */
  | { type: "exportCsv"; tableId: string; delimiter?: "," | "\t" }
  /** ブック全体を Excel 形式（.xlsx）にする。テーブル1つを1シートの Excel のテーブルにする */
  | { type: "exportXlsx" }
  /** 専用ファイルを、新しいブックとして開く */
  | { type: "openFile"; file: Blob; fileName: string }
  /**
   * テーブルを探す。エンジンの順番待ちの外で少しずつ進めるので、探しているあいだも入力や保存はできる。
   * 新しい find が来たら前の検索はやめる（"stopped"）
   */
  | { type: "find"; tableId: string; query: FindQuery; from?: FindFrom }
  /** 探している途中の検索をやめる（検索欄を閉じたとき） */
  | { type: "cancelFind" }
  /** 1つのセルの当たる所を置き換える（row は表示順、col は左から何列目か） */
  | { type: "replaceCell"; tableId: string; row: number; col: number; query: FindQuery; replacement: string }
  /** 表示中の行だけを対象に、置換予定の件数と例を返す。値と履歴は変えない */
  | { type: "previewReplaceAll"; tableId: string; query: FindQuery; replacement: string }
  /** 表示中の行をまとめて置換する。1回の「元に戻す」で全部戻る */
  | { type: "replaceAll"; tableId: string; query: FindQuery; replacement: string }
  /**
   * 列の絞り込みの条件を変える（condition が null ならその列の条件を消す）。ほかの列の条件と合わせて絞り込み直す。
   * 行の番号（row）を使うやり取りはすべて、絞り込み中は見えている行の番号になる
   */
  | { type: "previewFilter"; tableId: string; groups: ColumnFilter[][]; filters?: ColumnFilter[] | undefined }
  | { type: "applyFilter"; tableId: string; groups: ColumnFilter[][]; filters?: ColumnFilter[] }
  | { type: "setSavedFilters"; tableId: string; savedFilters: SavedFilter[] }
  | { type: "setFilter"; tableId: string; columnId: string; condition: FilterCondition | null }
  /** 選んでいるセルの値と同じ行だけを見せる（その列の条件にする） */
  | { type: "filterByCell"; tableId: string; row: number; columnId: string }
  /** 絞り込みをやめて、すべての行を見せる */
  | { type: "clearFilter"; tableId: string }
  /** 今の条件で絞り込み直す（直した行・足した行のうち、条件に合わない行を隠す） */
  | { type: "reapplyFilter"; tableId: string }
  /** 値の一覧で絞り込むための、列の違う値と行数 */
  | { type: "filterValues"; tableId: string; columnId: string }
  /** 表示行の健康状態と列ごとの該当項目。空欄は警告に含めない */
  | { type: "dataCheckStatus"; tableId: string }
  /** 見えている行の診断件数。columnId を省略した場合だけ全列を調べる。progress は調べ終えた列の数 */
  | { type: "dataCheck"; tableId: string; columnId?: string }
  | { type: "undo" }
  | { type: "redo" };

/** Worker の実行順と画面側の応答監視で共用する。診断は先行操作を待つが後続を待たせない。 */
export function requestLane(type: EngineRequestBody["type"]) {
  if (type === "find" || type === "cancelFind") return "parallel";
  if (type === "recordRecovery") return "recovery";
  if (type === "dataCheckStatus" || type === "duplicateColumns") return type;
  return "serial";
}

export type EngineRequest = EngineRequestBody & { id: number };

/** 取り消しは同じ id の操作だけに届け、実行待ちの列に並べない。 */
export type EngineCommand = (EngineRequest & { cancellable?: true }) | { type: "cancelRequest"; id: number };

export type EngineResultMap = {
  ping: { protocolVersion: number };
  setKeepBlankRows: { enabled: boolean };
  setAutoColors: { enabled: boolean };
  setLocale: { locale: Locale };
  /** 起動したときは、いつも新しいブック。activeTableId はその空の表 */
  open: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };
  /**
   * needTruncate：10万字を超えるセルがあるので開いていない。message にどの列の何件かを書く。
   * 利用者が「切り詰めて開く」を選んだら truncateLongText を付けて頼み直す
   */
  openCsv:
    | { ok: true; inferredShiftJis?: boolean; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; widthSamples: string[][][]; notice: string | null }
    | { ok: false; message: string; needTruncate?: boolean; encodingError?: boolean };
  /** tableIds と widthSamples は今回追加したテーブルだけを追加順に並べる。 */
  importFiles:
    | { ok: true; workbook: WorkbookInfo; tableIds: string[]; widthSamples: string[][][]; notice: string | null }
    | { ok: false; message: string; needTruncate?: boolean; textColumns?: string[]; encodingIndex?: number; encodingError?: boolean };
  /** font：開いたファイルの本文のフォントの名前（読めなければ null）。Excel 形式で保存するときは、いつも BIZ UDゴシックに変える（上書きの確認で知らせる） */
  openExcel:
    | { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; widthSamples: string[][][]; notice: string | null; font: string | null }
    | { ok: false; message: string; needTruncate?: boolean };
  /**
   * columns[列][行]。表示用の文字列で、空値は空文字。
   * repeats[隠す列][行]は、「グループ化」列ごと（左からの順）に、上の行と同じ値なら 1（そういう列がなければ付けない）。
   * rowNumbers[行]は、絞り込み中だけ、絞り込む前の行番号（1 から）
   */
  /** errors：計算列で計算できない行の理由（その範囲にエラーのある列だけ。col は左からの列の番号、messages は行ごとの理由か null） */
  getRows: {
    start: number;
    columns: string[][];
    violations?: { col: number; marks: Uint8Array }[];
    repeats?: Uint8Array[];
    rowNumbers?: number[];
    errors?: { col: number; messages: (string | null)[] }[];
  };
  getEditText: { text: string };
  createTable: { tableId: string; workbook: WorkbookInfo };
  setCell: SetCellResult;
  pasteCells: PasteResult;
  insertNow: PasteResult;
  clearCells: { workbook: WorkbookInfo; skipped?: boolean };
  trimEdgeSpace: { workbook: WorkbookInfo };
  previewSplitColumn: { names: string[]; examples: string[][]; version: number };
  splitColumn: { workbook: WorkbookInfo };
  canDecodeUrls: { available: boolean };
  /** decoded：読める形に戻したセルの数。failed：UTF-8 として読めず変えなかったセルの数（firstFailed はその最初の場所） */
  decodeUrls: { workbook: WorkbookInfo; decoded: number; failed: number; firstFailed: string | null };
  fillBlanks: { workbook: WorkbookInfo; filled: number };
  /** filled：入れたセルの数。needOverwrite：上書きする値のあるセルの数（何も変えていない） */
  fillDown:
    | { ok: true; workbook: WorkbookInfo; filled: number }
    | { ok: false; needOverwrite: number }
    | { ok: false; message: string };
  copyCells: { text: string; cutVersion: number };
  addRows: { workbook: WorkbookInfo };
  promoteHeaders: EditResult & ({ ok: true; changed: number } | { ok: false });
  deleteRows: { workbook: WorkbookInfo };
  sortRows: { workbook: WorkbookInfo };
  duplicateCounts: { counts: Record<string, number> };
  duplicateColumns: { status: "done"; columns: number[] } | { status: "stopped" };
  countDuplicates: ({ ok: true } & DuplicatePreview) | { ok: false; message: string };
  removeDuplicates: { ok: true; workbook: WorkbookInfo; removed: number } | { ok: false; message: string };
  addColumns: { columnIds: string[]; workbook: WorkbookInfo };
  deleteColumns: EditResult;
  moveColumns: { workbook: WorkbookInfo };
  previewValidation: { ok: true; count: number } | { ok: false; message: string };
  updateColumn: EditResult;
  widestTexts: { texts: string[] };
  setImportWidths: { workbook: WorkbookInfo };
  setEditedWidths: Record<string, never>;
  setColumnWidths: { workbook: WorkbookInfo };
  countChoiceUse: { count: number };
  selectionSummary: { count: number; excluded: number; sum?: string; average?: string };
  groupDetails: { ok: true; source: string; headers: string[]; rows: { number: number; values: string[] }[]; next: number | null }
    | { ok: false; message: string };
  previewGroup: { ok: true; headers: string[]; rows: string[][]; count: number; errors: number } | { ok: false; message: string };
  applyGroup: { workbook: WorkbookInfo; tableId: string; errors: number };
  detachGroup: { workbook: WorkbookInfo };
  summaryPreview: { results: Partial<Record<SummaryKind, SummaryResult>> };
  previewTypeChange: TypeChangePreview;
  changeType: { workbook: WorkbookInfo };
  /** 数式を確かめた結果。正しければ結果の型の名前と、計算の結果で置き換わる今の値の数 */
  previewFormula: FormulaPreview;
  setFormula: EditResult;
  previewSummaryFormula: FormulaPreview;
  setSummaryFormula: EditResult;
  addConstant: { ok: true; workbook: WorkbookInfo; constantId: string };
  updateConstant: EditResult;
  deleteConstant: EditResult;
  setScripts: EditResult;
  runMacro: { ok: true; workbook: WorkbookInfo; log: string } | { ok: false; message: string; log?: string };
  setFrozen: { workbook: WorkbookInfo };
  setStripes: { workbook: WorkbookInfo };
  setReadOnly: { workbook: WorkbookInfo };
  renameTable: EditResult;
  deleteTable: { workbook: WorkbookInfo };
  duplicateTable: { tableId: string; workbook: WorkbookInfo };
  moveTable: { workbook: WorkbookInfo };
  copyTable: { ok: true; text: string; html: string; rows: number } | { ok: false; message: string };
  /** needTruncate は openCsv と同じ */
  pasteTable: { ok: true; tableId: string; workbook: WorkbookInfo; notice: string | null } | { ok: false; message: string; needTruncate?: boolean };
  newBook: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };
  recordRecovery: { ok: boolean };
  restoreRecovery: { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; meta: RecoveryMeta } | { ok: false };
  saveFile: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  addSnapshot: EditResult;
  setSnapshotMemo: EditResult;
  deleteSnapshot: EditResult;
  snapshotFile: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  copyWithoutHistory: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  /** renamed：Excel 形式のときの、Excel の決まりに合わせて変えた名前 */
  /** fileName：ダウンロードするときのファイル名（ブックの名前から作る） */
  fileContent: { ok: true; file: Blob; fileName: string; revision: number; renamed: RenamedName[] } | { ok: false; message: string };
  /** saved：現在の内容が、ファイルに書いた内容と同じか（書いているあいだの変更が残っていれば false） */
  discardSave: { ok: true };
  fileSaved: { ok: true; book: BookInfo; saved: boolean; workbook?: WorkbookInfo };
  setBookName: { book: BookInfo };
  exportErrorRows: { count: number };
  exportCsv: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  /** renamed：Excel の決まりに合わせて変えたシート名・テーブル名 */
  exportXlsx: { ok: true; file: Blob; fileName: string; renamed: RenamedName[] } | { ok: false; message: string };
  openFile: { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo } | { ok: false; message: string };
  find: FindResult;
  cancelFind: Record<string, never>;
  replaceCell: ReplaceResult;
  previewReplaceAll: ReplacePreviewResult;
  replaceAll: ReplaceResult;
  previewFilter: { ok: true; count: number } | { ok: false; message: string };
  applyFilter: EditResult;
  setSavedFilters: { workbook: WorkbookInfo };
  setFilter: EditResult;
  filterByCell: EditResult;
  clearFilter: { workbook: WorkbookInfo };
  reapplyFilter: EditResult & { workbook: WorkbookInfo };
  filterValues: FilterValuesResult;
  dataCheckStatus: DataCheckStatusResult;
  dataCheck: DataCheckResult;
  undo: { workbook: WorkbookInfo; label: string | null };
  redo: { workbook: WorkbookInfo; label: string | null };
};

export type EngineResult = EngineResultMap[keyof EngineResultMap];

/** Worker から画面へ、リクエストと関係なく知らせること */
export type EngineEvent =
  | { type: "saveStatus"; status: SaveStatus }
  | { type: "recoveryChange"; reset: boolean; dirty: boolean };

/** 編集された列の幅を画面側で測り直すための候補。ブック本体には残さない。 */
export type EditedWidthSamples = { tableIndex: number; columns: { index: number; texts: string[] }[] };

export type EngineMessage =
  | { id: number; kind: "result"; result: EngineResult; fitSamples?: EditedWidthSamples[] }
  | { id: number; kind: "error"; error: string; cancelled?: true }
  | { id: number; kind: "progress"; loaded: number; total: number }
  /** 結果より先に送る途中の結果（今は検索の最初の1件だけ） */
  | { id: number; kind: "partial"; data: FindFirst }
  | { id: 0; kind: "event"; event: EngineEvent };
