import type { WorkerGroup } from "./parallel";
import { sortOrderParallel } from "./query/sort";
import type { BookScripts } from "../shared/protocol";
import type { CustomFunctions } from "./formula/custom";
import { scriptMessages } from "../shared/i18n/bookScripts";
// ワークブック：テーブルの集まりと、編集の操作。
// 操作はすべてここを通り、元に戻す記録（History）と、保存が必要な印（変更のあったチャンク・メタ情報）を残す。

import { formulaCellMessage, formulaInCellMessage, FORMULA_START } from "../shared/formula/formulaMessages";
import type { CellRange, ColumnChanges, ColumnWidth, ConstantChanges, ConstantInfo, ConstantType, NowText, PasteResult, SnapshotInfo, SummaryResult, TableInfo, TypeChangePreview, WorkbookInfo } from "../shared/protocol";
import type { FileSnapshot, PackedBook } from "./io/frogel/frogel";
import { MAX_ZIP_ENTRIES, type PackedBlob } from "./io/zip";
import { CONSTANT_TYPES, MAX_SNAPSHOT_MEMO, nowFor, nowTimeFor } from "../shared/protocol";
import {
  CHOICE_COLOR_ORDER,
  COLUMN_TYPES,
  CURRENCIES,
  DEFAULT_FORMAT,
  MAX_CHOICES,
  MAX_COLUMNS,
  MAX_CONSTANTS,
  MAX_TABLES,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  TYPE_LABELS,
  defaultWidth,
  headerFitWidth,
  summaryKindsFor,
  type ColumnFormat,
  type ColumnMeta,
  type ColumnType,
  type CurrencyCode,
  type SummaryKind,
} from "../shared/schema";
import { CLIPBOARD_CONFIRM_CELLS } from "../shared/protocol";
import { allSummaries, type SummaryContext } from "./query/summary";
import { clipboardColumn } from "./io/clipboard/columnText";
import { quoteTsv } from "../shared/tsv";
import { History, type Command } from "./history";
import { createColumn, type Column } from "./store/column";
import { makeConstant, MAX_CONSTANT_MEMO, type BookConstant } from "./store/constant";
import { Table, type SortKey, type TableColumn } from "./store/table";
import { sortLabel } from "../shared/sort";
import { convertColumn } from "./types/convert";
import { countStale } from "./query/filter";
import { inferType } from "./types/infer";
import { FormulaError, columnShapeOf, todayDays, typeName } from "./formula/compile";
import { closeParens, formulasOf, referencedConstants, referencedNames, renameColumnInFormula, renameColumnsInFormula, renameConstantInFormula, renameTableInFormula, rewriteFormulas, type FormulaKey } from "./formula/parse";
import { checkFormula, checkSummaryFormula, columnsUsedByFormulas, dependentsOf, foreignUsersOf, recalcBook, recalcBookParallel, tableUsersOf } from "./formula/recalc";
import { editText, formatValue, parseInput, type CellRaw, type ParseContext } from "./types/values";
import { ruleError } from "./validation";
import { makeSeries, SeriesError } from "./types/series";
import { readOnlyUnlock, readOnlyMessage } from "../shared/readOnly";
import { decodeWebAddress } from "../shared/links";
import { duplicatePositions, scanPositions } from "./query/duplicates";
import { widestTexts } from "./query/widest";
import { copiedTableName, defaultColumnName, defaultConstantName, defaultTableName, isDefaultTableName, msg } from "../shared/i18n";

/** 列の幅を、決まった範囲の整数に収める */
function clampWidth(width: number): number {
  return Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, width)));
}

/** 画面に出せる日本語のメッセージを持つ、操作のエラー */
export class EditError extends Error {
  constructor(
    message: string,
    readonly notInChoices = false,
  ) {
    super(message);
  }
}

type PasteSummary = Omit<PasteResult, "workbook">;

/** 貼り付け・置換で入れなかったセルを、理由（型に合わない・10万字を超える）ごとに数える */
class Skipped {
  private rejected = 0;
  private firstError: string | null = null;
  private tooLong = 0;
  private firstTooLong: string | null = null;

  add(parsed: { message: string; tooLong?: number }, table: Table, row: number, name: string): void {
    // 行番号の整形は最初のエラーを表示するときだけ行う。
    const where = () => msg.workbook.cellAt((table.viewPosition(row) + 1).toLocaleString("ja-JP"), name);
    if (parsed.tooLong !== undefined) {
      this.tooLong++;
      this.firstTooLong ??= msg.workbook.tooLongAt(where(), parsed.tooLong.toLocaleString("ja-JP"));
    } else {
      this.rejected++;
      this.firstError ??= msg.workbook.errorAt(where(), parsed.message);
    }
  }

  summary(): { rejected: number; firstError: string | null; tooLong: number; firstTooLong: string | null } {
    return { rejected: this.rejected, firstError: this.firstError, tooLong: this.tooLong, firstTooLong: this.firstTooLong };
  }
}

/** 書き換えたセルの記録（元に戻す用）。行オブジェクトを作らないよう、配列を並べて持つ */
class CellChanges {
  /** table：絞り込み中なら、直した行を覚えさせる（条件に合わなくなっても見せたままにする） */
  constructor(private readonly table: Table) {}

  readonly columns: Column[] = [];
  readonly slots: number[] = [];
  readonly before: (CellRaw | null)[] = [];
  readonly after: (CellRaw | null)[] = [];

  record(column: Column, slot: number, value: CellRaw | null): void {
    this.columns.push(column);
    this.slots.push(slot);
    this.before.push(column.value(slot));
    this.after.push(value);
    column.set(slot, value);
    this.table.touch(slot);
  }

  undo(): void {
    for (let i = this.slots.length - 1; i >= 0; i--) {
      this.columns[i]!.set(this.slots[i]!, this.before[i]!);
      this.table.touch(this.slots[i]!);
    }
  }

  redo(): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.columns[i]!.set(this.slots[i]!, this.after[i]!);
      this.table.touch(this.slots[i]!);
    }
  }

  get size(): number {
    return this.slots.length;
  }
}

export { formulaCellMessage, formulaInCellMessage };

/** 操作の1つの手順。いくつかをまとめて1つの「元に戻す」にする */
type Step = { undo(): void; redo(): void };


function combine(steps: readonly Step[]): Step {
  return {
    undo: () => {
      for (let i = steps.length - 1; i >= 0; i--) steps[i]!.undo();
    },
    redo: () => {
      for (const step of steps) step.redo();
    },
  };
}

/** 値から型を決めた列 */
type Decided = { name: string; type: ColumnType };

function typeNotice(decided: readonly Decided[]): string | null {
  if (decided.length === 0) return null;
  const tail = msg.workbook.typeTail;
  if (decided.length === 1) return msg.workbook.typeDecidedOne(decided[0]!.name, TYPE_LABELS[decided[0]!.type], tail);
  const list = decided.map((d) => msg.workbook.typeDecidedItem(d.name, TYPE_LABELS[d.type])).join(msg.workbook.typeDecidedSeparator);
  return msg.workbook.typeDecidedMany(decided.length, list, tail);
}

/** 新しく作る列の幅（名前が収まらなければ広げる。headerFitWidth） */
const NEW_COLUMN_WIDTH = 120;


/** 保存するときに消す、空のテーブル・行・列 */
export type Blanks = {
  tables: Table[];
  /** 残すテーブルの、空の行（表示順の位置。昇順）と空の列 */
  inTables: { table: Table; rows: number[]; columns: TableColumn[] }[];
};

/**
 * 内容が同じかを見分ける印。mark は内容を変えた操作の番号（History.contentMark）、
 * readOnly は読み取り専用のテーブル（切り替えは元に戻すに入らないが、保存していない変更には数える）、
 * view は見た目の設定（列幅・グループ化・列の固定・縞）を変えた回数
 */
export type ContentStamp = { readonly mark: number; readonly readOnly: string; readonly view: number };

/** ZIP の1項目に足される大きさ（見出しと目次。名前は blobs/ と SHA-256 の16進） */
const ZIP_ENTRY_OVERHEAD = 30 + 46 + 2 * 70;
/** ZIP64 を使わないので、ファイルは 4GB 未満（manifest の分を少し残す） */
const ZIP_MAX_BYTES = 0xffffffff - 64 * 1024 * 1024;

function snapshotInfo(s: FileSnapshot): SnapshotInfo {
  return { number: s.number, memo: s.memo ?? "", createdAt: s.createdAt, appVersion: s.appVersion };
}

function range(start: number, end: number): number[] {
  return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}

export class Workbook {
  tables: Table[] = [];
  nextTableId = 1;
  /** ブックの定数（税率など、ブックに1つだけある値。どのテーブルの数式からも {名前} で使う） */
  constants: BookConstant[] = [];
  nextConstantId = 1;
  scripts: BookScripts | undefined;
  private functions: CustomFunctions | undefined;

  /** 読み込み・取り消し時も、コンパイル済みの関数とソースを対で扱う。 */
  installScripts(scripts: BookScripts | undefined, functions: CustomFunctions | undefined): void {
    this.scripts = scripts;
    this.functions = functions;
    for (const table of this.tables) table.customFunctions = functions;
  }

  setScripts(scripts: BookScripts | undefined, functions: CustomFunctions | undefined): void {
    const before = this.scripts;
    const previous = this.functions;
    const undo = () => this.installScripts(before, previous);
    const redo = () => this.installScripts(scripts, functions);
    redo();
    try {
      // 使用中の関数の削除や、既存の呼び出しと合わない型変更を防ぐ。
      if (previous || functions) {
        const today = todayDays();
        for (const table of this.tables) for (const c of table.columns) {
          if (c.meta.formula) checkFormula(table, c, c.meta.formula, today, this.constants, this.tables);
          if (c.meta.summaryFormula) checkSummaryFormula(table, c.meta.summaryFormula, today, this.constants, this.tables);
        }
      }
    } catch (error) {
      undo();
      throw error;
    }
    this.commit({ label: scriptMessages().edit, undo, redo });
  }

  /** 実行前の表には触れず、全操作に成功した場合にだけ作業用の表へ切り替える。 */
  macroCopy(): Workbook {
    const copy = new Workbook(this.context);
    copy.tables = this.tables.map((source) => {
      const table = this.copyTableData(source, source.id, source.name);
      table.readOnly = source.readOnly;
      table.markSorted(source.sorted());
      if (source.filtered) {
        const shown = Uint8Array.from({ length: source.rowCount }, (_, i) => Number(source.isShown(source.slot(i))));
        table.setFilter(structuredClone(source.filters), shown);
        for (let i = 0; i < source.rowCount; i++) if (source.touched.has(source.slot(i))) table.touch(i);
        table.filterOutdated = source.filterOutdated;
      }
      return table;
    });
    copy.nextTableId = this.nextTableId;
    copy.constants = this.constants;
    copy.installScripts(this.scripts, this.functions);
    copy.recalc();
    return copy;
  }

  applyMacro(copy: Workbook): void {
    this.tables = copy.tables;
    this.nextTableId = copy.nextTableId;
    this.history.markIrreversible();
    this.changed();
  }
  /** 履歴の時点（古い順。ディスカッション #107） */
  snapshots: FileSnapshot[] = [];
  /** 次に残す時点の番号。時点を消しても、元に戻しても下げない（番号を使い回さない。ディスカッション #116） */
  nextSnapshotNumber = 1;
  /**
   * 時点が使う列データ（名前 → 圧縮データ）。保存するときに、圧縮し直さずにそのまま入れる。
   * 時点を消しても、元に戻すで使うので捨てない（ブックを開き直すと空になる）
   */
  blobs = new Map<string, PackedBlob>();
  readonly history = new History();
  /** 変更があったときに呼ぶ（保存していない変更があるかを知らせるのに使う） */
  onChange: (() => void) | null = null;
  /** 見た目の設定を変えたときに呼ぶ（内容の変更とは分けて知らせる） */
  onViewChange: (() => void) | null = null;
  /** 保存したときの内容の印 */
  private saved: ContentStamp = { mark: 0, readOnly: "", view: 0 };
  /** 見た目の設定を変えた回数。元の設定に戻しても減らさない（数え直すと、テーブルや列を足し消しするたびに比べ直すことになるため） */
  private viewMark = 0;

  constructor(private readonly context: () => ParseContext) {}

  /** 絞り込んだあとに直した・足した行のうち、条件に合わない行の数え方 */
  private readonly staleCounter = (table: Table) => countStale(table, this.context());

  get hasScripts(): boolean {
    return !!this.scripts || this.snapshots.some((s) => s.scripts);
  }

  info(): WorkbookInfo {
    return {
      tables: this.tables.map((t) => t.info(this.staleCounter, this.summaryContext())),
      constants: this.constants.map((c) => this.constantInfo(c)),
      ...(this.scripts && { scripts: this.scripts }),
      ...(this.hasScripts && { hasScripts: true }),
      snapshots: this.snapshots.map(snapshotInfo),
      snapshotBytes: this.snapshotBytes(),
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
      blank: this.isBlank(),
    };
  }

  /** 集計行の集計の式を計算するのに要るもの */
  private summaryContext(): SummaryContext {
    return { constants: this.constants, today: todayDays(), tables: this.tables };
  }

  /** 履歴の操作が内容を変えたテーブル */
  private readonly commandTables = new WeakMap<Command, readonly Table[]>();

  table(id: string): Table {
    const t = this.tables.find((x) => x.id === id);
    if (!t) throw new EditError(msg.workbook.tableNotFound);
    return t;
  }

  tableInfo(id: string): TableInfo {
    return this.table(id).info(this.staleCounter, this.summaryContext());
  }

  newTableId(): string {
    let id = `t${this.nextTableId++}`;
    while (this.tables.some((t) => t.id === id)) id = `t${this.nextTableId++}`;
    return id;
  }


  /** 現在の保存対象を識別する印。ファイルに書く内容を作ったときに取っておき、書けたら markSaved に渡す */
  contentStamp(): ContentStamp {
    return { mark: this.history.contentMark(), readOnly: this.readOnlyKey(), view: this.viewMark };
  }

  /** stamp を取ったときの内容を「保存したとき」とする（省けば現在の内容） */
  markSaved(stamp: ContentStamp = this.contentStamp()): void {
    this.saved = stamp;
  }

  /**
   * 保存したときから内容が変わったか。空の行・列・テーブル・定数を足す・消すだけの操作は数えない（保存するときに消すので）。
   * 元に戻すで保存したときの状態まで戻れば、変わっていないことになる
   */
  contentChanged(): boolean {
    const now = this.contentStamp();
    return now.mark !== this.saved.mark || now.readOnly !== this.saved.readOnly;
  }

  /** 保存したときから、見た目の設定だけを変えたか（内容の変更とは別に見る） */
  viewChanged(): boolean {
    return this.viewMark !== this.saved.view;
  }

  /** 見た目の設定を変えた */
  private changedView(): void {
    this.viewMark++;
    this.onViewChange?.();
  }

  // ---- 空のテーブル・行・列 ----

  /** 値がなく、名前も型も作ったときのままの列（選択肢を作った列も残す） */
  isBlankColumn(table: Table, column: TableColumn): boolean {
    return table.isBlankColumn(column);
  }

  /** 値がなく、名前も作ったときのままで、列もすべて作ったときのままのテーブル */
  isBlankTable(table: Table): boolean {
    return isDefaultTableName(table.name) && table.columns.every((c) => this.isBlankColumn(table, c));
  }

  /** 表示順の position 行目のすべてのセルが空か */
  private isBlankRow(table: Table, position: number): boolean {
    return table.isBlankRow(position);
  }

  /** 数式が参照する定数は、未入力でもファイルに残す。 */
  private isBlankConstant(c: BookConstant): boolean {
    return c.untouched === true && this.constantUsers(c.meta.name).length === 0;
  }

  constantsWithoutBlanks(): BookConstant[] {
    return this.constants.filter((c) => !this.isBlankConstant(c));
  }

  /** ブックのすべてが空（保存するものがない）。数式に関わる空の列は .bluut に残すので、それがあれば空ではない */
  isBlank(): boolean {
    if (this.scripts || this.snapshots.length > 0 || !this.tables.every((t) => this.isBlankTable(t)) || this.constants.some((c) => !this.isBlankConstant(c))) return false;
    const kept = this.formulaColumns();
    return !this.tables.some((t) => t.columns.some((c) => kept.has(c)));
  }

  /** 数式に関わる列：計算列・集計の式が使っている列と、集計の式を持つ列。空でも .bluut に残す（除くと、開き直したときに式が壊れる・消える） */
  private formulaColumns(): Set<TableColumn> {
    const out = columnsUsedByFormulas(this.tables);
    for (const table of this.tables) for (const c of table.columns) if (c.meta.summaryFormula !== undefined) out.add(c);
    return out;
  }

  /** どの形式のファイルにも入らない列だけか（足す・消す・移すだけなら、内容を変えた操作に数えない） */
  private neverInFile(table: Table, columns: readonly TableColumn[]): boolean {
    if (!columns.every((c) => this.isBlankColumn(table, c))) return false;
    const kept = this.formulaColumns();
    return !columns.some((c) => kept.has(c));
  }

  /** どの形式のファイルにも入らないテーブルか */
  private tableNeverInFile(table: Table): boolean {
    return this.isBlankTable(table) && this.neverInFile(table, table.columns);
  }

  /**
   * ファイルに入れない、空のテーブル・行・列を探す。ブックのすべてが空なら、何も除かない（保存しないので）。
   * 残すテーブルの列がすべて空なら、左端の1列は残す（列のないテーブルは作れないので）。
   * keepFormulaColumns：数式に関わる空の列を残す（formulaColumns）。数式も書く .bluut だけで使う
   */
  findBlanks(keepFormulaColumns = false): Blanks {
    if (this.isBlank()) return { tables: [], inTables: [] };
    const kept = keepFormulaColumns ? this.formulaColumns() : new Set<TableColumn>();
    const tables: Table[] = [];
    const inTables: Blanks["inTables"] = [];
    for (const table of this.tables) {
      if (this.isBlankTable(table) && !table.columns.some((c) => kept.has(c))) {
        tables.push(table);
        continue;
      }
      const rows = table.blankRows();
      let columns = table.columns.filter((c) => this.isBlankColumn(table, c) && !kept.has(c));
      if (columns.length === table.columns.length) columns = columns.slice(1);
      if (rows.length > 0 || columns.length > 0) inTables.push({ table, rows, columns });
    }
    return { tables, inTables };
  }

  /**
   * ファイルに書き出すためのテーブル：空のテーブル・行・列を除いたもの（ブックの内容は変えない）。
   * 値の列はもとのテーブルのものをそのまま使い、行の並びだけを作り直す。keepFormulaColumns は findBlanks と同じ
   */
  tablesWithoutBlanks(keepFormulaColumns = false, blanks = this.findBlanks(keepFormulaColumns)): Table[] {
    const { tables, inTables } = blanks;
    const dropped = new Set(tables);
    return this.tables
      .filter((t) => !dropped.has(t))
      .map((table) => {
        const blank = inTables.find((b) => b.table === table);
        if (!blank) return table;
        const copy = new Table(table.id, table.name);
        const removedColumns = new Set(blank.columns);
        copy.columns = table.columns.filter((c) => !removedColumns.has(c));
        copy.frozenColumns = table.columns.slice(0, table.frozenColumns).filter((c) => !removedColumns.has(c)).length;
        copy.rowStripes = table.rowStripes;
        copy.columnStripes = table.columnStripes;
        copy.readOnly = table.readOnly;
        copy.nextColumnId = table.nextColumnId;
        copy.loadOrder(table.order.subarray(0, table.rowCount), table.slotCount, blank.rows);
        return copy;
      });
  }

  /** 保存成功後に空行・空列をまとめて除く。書き出し時の判定を再利用し、セルを再走査しない。 */
  removeSavedBlanks(blanks: Blanks["inTables"]): boolean {
    const steps: Step[] = [];
    const tables: Table[] = [];
    // CSV などは式を保存しないが、画面上の式に必要な列は残す。
    const kept = blanks.some((b) => b.columns.length) ? this.formulaColumns() : null;
    let rowCount = 0;
    let columnCount = 0;
    for (const { table, rows, columns } of blanks) {
      if (table.readOnly) continue;
      const before = steps.length;
      if (rows.length) {
        steps.push(this.removeRowsStep(table, rows));
        rowCount += rows.length;
      }
      if (columns.length) {
        const remove = new Set(columns.filter((column) => !kept?.has(column)));
        const targets = table.columns.flatMap((column, index) => remove.has(column) ? [{ column, index }] : []);
        if (targets.length) {
          steps.push(this.removeColumnsStep(table, targets));
          columnCount += targets.length;
        }
      }
      if (steps.length > before) tables.push(table);
    }
    if (!steps.length) return false;
    const labels = [];
    if (rowCount) labels.push(msg.history.deleteRows(rowCount, rowCount.toLocaleString("ja-JP")));
    if (columnCount) labels.push(msg.history.deleteColumns(columnCount, columnCount.toLocaleString("ja-JP")));
    this.commit({ ...combine(steps), label: labels.join(" / "), neutral: true }, tables);
    return true;
  }

  /** 保存されていない変更があることを知らせる */
  changed(command?: Command): void {
    this.recalc(command);
    this.onChange?.();
  }

  /** 計算列をすべて計算し直す（値を変える操作のあと・開いたあと）。計算列がなければ何もしない */
  async recalcParallel(group: WorkerGroup): Promise<void> {
    for (const table of this.tables) table.customFunctions = this.functions;
    await recalcBookParallel(this.tables, todayDays(), this.constants, group);
  }

  recalc(command?: Command): void {
    const today = todayDays();
    for (const table of this.tables) table.customFunctions = this.functions;
    const table = command && this.commandTables.get(command)?.[0];
    const edit = table && command?.cellEdit ? { table, ...command.cellEdit } : undefined;
    recalcBook(this.tables, today, this.constants, edit);
  }

  /**
   * table：内容を変えたテーブル（読み取り専用にしたあとは、その操作を元に戻す・やり直すことを止める）。
   * neutralAfterRecalc：計算し直したあとで、内容を変えない操作かを決める（変更を知らせる前に決める）
   */
  private commit(command: Command, table: Table | readonly Table[] | null = null, neutralAfterRecalc?: () => boolean): void {
    if (table) this.commandTables.set(command, table instanceof Table ? [table] : table);
    this.history.push(command);
    this.recalc(command);
    if (neutralAfterRecalc) command.neutral = neutralAfterRecalc();
    this.onChange?.();
  }

  /** 内容を変えるテーブル。読み取り専用なら、理由と解除の仕方を出して止める */
  private editable(tableId: string): Table {
    const table = this.table(tableId);
    if (table.readOnly) throw new EditError(readOnlyMessage(table.name));
    return table;
  }

  /** テーブルを読み取り専用にする・解除する（元に戻す記録には残さないが、保存していない変更にする） */
  setReadOnly(tableId: string, on: boolean): void {
    const table = this.table(tableId);
    if (table.readOnly === on) return;
    table.readOnly = on;
    this.onChange?.();
  }

  /** 読み取り専用のテーブルの id を並べたもの（保存したときと比べるため） */
  private readOnlyKey(): string {
    return this.tables
      .filter((t) => t.readOnly)
      .map((t) => t.id)
      .join("\n");
  }

  private column(table: Table, columnId: string): { index: number; column: TableColumn } {
    const index = table.columnIndex(columnId);
    if (index < 0) throw new EditError(msg.check.columnNotFound);
    return { index, column: table.columns[index]! };
  }

  /** 行の番号（絞り込み中は見えている行の番号）が表の中か */
  private checkRow(table: Table, row: number): void {
    if (!Number.isInteger(row) || row < 0 || row >= table.viewCount()) throw new EditError(msg.workbook.rowNotFound);
  }

  // ---- テーブル ----

  /** CSV・Excel を新しいブックとして開く。既存の表をすべて取り込み、追加履歴は作らない。 */
  loadTables(tables: readonly Table[]): void {
    if (this.tables.length) throw new Error("loadTables requires an empty workbook");
    for (const table of tables) {
      table.name = this.uniqueTableName(table.name);
      this.tables.push(table);
    }
  }

  private checkTableLimit(): void {
    if (this.tables.length >= MAX_TABLES) throw new EditError(msg.workbook.tableLimit(MAX_TABLES));
  }

  private checkConstantLimit(adding: number): void {
    if (adding > 0 && this.constants.length + adding > MAX_CONSTANTS) {
      throw new EditError(msg.workbook.constantLimit(MAX_CONSTANTS));
    }
  }

  /** テーブルを足す（元に戻すと消える）。after を渡せば、そのテーブルのすぐ下に置く（なければ最後） */
  addTable(table: Table, label = msg.history.addTable, after: Table | null = null): void {
    this.checkTableLimit();
    table.name = this.uniqueTableName(table.name);
    const add = () => {
      const index = after ? this.tables.indexOf(after) : -1;
      if (index >= 0) this.tables.splice(index + 1, 0, table);
      else this.tables.push(table);
    };
    const remove = () => {
      this.tables = this.tables.filter((t) => t !== table);
    };
    add();
    this.commit({ label, undo: remove, redo: add, neutral: this.tableNeverInFile(table) });
  }

  /** 新しいテーブルの名前（ほかと重ならない「テーブルN」） */
  newTableName(): string {
    let n = 1;
    while (this.tables.some((t) => t.name === defaultTableName(n))) n++;
    return defaultTableName(n);
  }

  /**
   * クリップボードから読んだテーブルを、afterTableId のテーブルのすぐ下に貼る（なければ最後）。
   * id はこのブックで新しく付け、名前が重なれば「売上 (2)」にする。貼ったテーブルの id を返す
   */
  pasteTable(source: Table, afterTableId: string | null, constants: readonly BookConstant[] = []): { tableId: string; notice: string | null } {
    this.checkTableLimit();
    // 計算列で使っている定数：このブックに同じ名前の定数がなければ足す。あれば、このブックの値を使う（値が違えば知らせる）
    const missing: BookConstant[] = [];
    const differs: string[] = [];
    for (const c of constants) {
      const here = this.constants.find((x) => x.meta.name === c.meta.name);
      if (here) {
        const same =
          here.meta.type === c.meta.type &&
          here.meta.format.currency === c.meta.format.currency &&
          (here.data.isNull(0) ? null : here.data.get(0)) === (c.data.isNull(0) ? null : c.data.get(0));
        if (!same) differs.push(c.meta.name);
        continue;
      }
      missing.push(c);
    }
    this.checkConstantLimit(missing.length);

    const table = new Table(this.newTableId(), source.name);
    table.columns = source.columns;
    table.nextColumnId = source.nextColumnId;
    table.frozenColumns = source.frozenColumns;
    table.rowStripes = source.rowStripes;
    table.columnStripes = source.columnStripes;
    const order = source.order.slice(0, source.rowCount);
    table.loadOrder(order, source.slotCount);
    for (const c of table.columns) c.data.ensureLength(table.slotCount);
    const after = afterTableId === null ? null : (this.tables.find((t) => t.id === afterTableId) ?? null);
    const added: BookConstant[] = [];
    for (const c of missing) {
      let id = `k${this.nextConstantId++}`;
      while (this.constants.some((x) => x.meta.id === id) || added.some((x) => x.meta.id === id)) id = `k${this.nextConstantId++}`;
      added.push({ ...c, meta: { ...c.meta, id } });
    }
    if (added.length === 0) {
      this.addTable(table, msg.history.pasteTable, after);
    } else {
      table.name = this.uniqueTableName(table.name);
      const add = () => {
        const index = after ? this.tables.indexOf(after) : -1;
        if (index >= 0) this.tables.splice(index + 1, 0, table);
        else this.tables.push(table);
        this.constants.push(...added);
      };
      const remove = () => {
        this.tables = this.tables.filter((t) => t !== table);
        this.constants = this.constants.filter((c) => !added.includes(c));
      };
      add();
      this.commit({ label: msg.history.pasteTable, undo: remove, redo: add });
    }
    const notices: string[] = [];
    if (added.length > 0) notices.push(msg.workbook.constantsAdded(added.map((c) => `{${c.meta.name}}`).join(msg.workbook.listSeparator)));
    if (differs.length > 0) {
      notices.push(msg.workbook.constantsDiffer(differs.map((n) => `{${n}}`).join(msg.workbook.listSeparator)));
    }
    return { tableId: table.id, notice: notices.length > 0 ? notices.join(msg.handler.sentenceSeparator) : null };
  }

  /** 空のテーブル（1行1列）を作る。列の型は最初に入力した値で決める。record なら元に戻す記録に残す */
  createTable(record = true): string {
    this.checkTableLimit();
    const table = new Table(this.newTableId(), this.newTableName());
    this.insertColumnsStep(table, 0, 1);
    this.insertRowsStep(table, 0, 1);
    if (record) {
      this.addTable(table, msg.history.createTable);
    } else {
      this.tables.push(table);
      this.changed();
    }
    return table.id;
  }

  /** 消した行は除き、現在の表示順で詰めて写す。 */
  private copyTableData(source: Table, id: string, name: string): Table {
    const copy = new Table(id, name);
    for (const { meta, data } of source.columns) {
      const values = createColumn(meta.type);
      for (let r = 0; r < source.rowCount; r++) values.push(data.value(source.slot(r)));
      copy.columns.push({ meta: structuredClone(meta), data: values });
    }
    copy.nextColumnId = source.nextColumnId;
    copy.frozenColumns = source.frozenColumns;
    copy.rowStripes = source.rowStripes;
    copy.columnStripes = source.columnStripes;
    copy.resetOrder(source.rowCount);
    return copy;
  }

  duplicateTable(tableId: string): string {
    this.checkTableLimit();
    const source = this.table(tableId);
    const copy = this.copyTableData(source, this.newTableId(), this.uniqueTableName(copiedTableName(source.name)));
    const add = () => {
      this.tables.splice(this.tables.indexOf(source) + 1, 0, copy);
    };
    const remove = () => {
      this.tables = this.tables.filter((t) => t !== copy);
    };
    add();
    this.commit({ label: msg.history.copyTable, undo: remove, redo: add, neutral: this.tableNeverInFile(copy) });
    return copy.id;
  }

  /** テーブルの並びを変える。to はほかのテーブルのあいだの位置（移すテーブルを除いて数える。0 なら一番上） */
  moveTable(tableId: string, to: number): void {
    const table = this.table(tableId);
    const from = this.tables.indexOf(table);
    if (!Number.isInteger(to) || to < 0 || to > this.tables.length - 1) throw new Error(msg.workbook.badMoveTarget);
    if (to === from) return;
    const apply = (at: number) => {
      this.tables.splice(this.tables.indexOf(table), 1);
      this.tables.splice(at, 0, table);
    };
    apply(to);
    this.commit({
      label: msg.history.moveTable,
      neutral: this.tableNeverInFile(table),
      undo: () => apply(from),
      redo: () => apply(to),
    });
  }

  renameTable(tableId: string, name: string): void {
    // 読み取り専用のテーブルは名前も変えない（2026-12-11 に開発者が決めた。元に戻す・やり直すも commit の2つ目の引数で止める）
    const table = this.editable(tableId);
    const next = name.trim();
    if (next === "") throw new EditError(msg.workbook.enterTableName);
    if (next === table.name) return;
    if (this.tables.some((t) => t !== table && t.name === next)) {
      throw new EditError(msg.workbook.duplicateTableName(next));
    }
    const before = table.name;
    // ほかのテーブルの列を使う数式（商品[単価]）の中のテーブル名も書き換える（このテーブル自身の数式も）
    const rewritten: { column: TableColumn; before: ColumnMeta; after: ColumnMeta }[] = [];
    for (const t of this.tables) {
      for (const c of t.columns) {
        const after = rewriteFormulas(c.meta, (source) => renameTableInFormula(source, before, next));
        if (after !== c.meta) rewritten.push({ column: c, before: c.meta, after });
      }
    }
    const apply = (forward: boolean) => {
      table.name = forward ? next : before;
      for (const r of rewritten) r.column.meta = forward ? r.after : r.before;
    };
    apply(true);
    this.commit({
      label: msg.history.renameTable,
      undo: () => apply(false),
      redo: () => apply(true),
    }, table);
  }

  deleteTable(tableId: string): void {
    this.deleteTables([tableId]);
  }

  /**
   * テーブルをまとめて消す（左サイドパネルで複数選んで消すとき）。元に戻すのは1回でまとめて。
   * 消さずに残るテーブルの数式（LOOKUP・EXISTS）で使っていれば、1つも消さない（いっしょに消すテーブルの数式で使っているのはよい）
   */
  deleteTables(tableIds: readonly string[]): void {
    const doomed = [...new Set(tableIds)].map((id) => this.table(id));
    if (doomed.length === 0) return;
    for (const table of doomed) {
      const users = tableUsersOf(this.tables, table).filter((u) => !doomed.includes(u.table));
      if (users.length > 0) {
        const names = users.slice(0, 3).map((u) => msg.workbook.usedByColumn(u.table.name, u.column.meta.name)).join(msg.workbook.listSeparator);
        throw new EditError(msg.workbook.tableInUse(table.name, users.length, names, users.length > 3));
      }
    }
    const neutral = doomed.every((t) => this.tableNeverInFile(t));
    // 並びの上から順に消し、戻すときは逆の順に元の位置へ入れる
    doomed.sort((a, b) => this.tables.indexOf(a) - this.tables.indexOf(b));
    const steps = doomed.map((t) => this.removeTableStep(t));
    this.commit({
      label: doomed.length === 1 ? msg.history.deleteTable : msg.history.deleteTables(doomed.length),
      neutral,
      undo: () => {
        for (let i = steps.length - 1; i >= 0; i--) steps[i]!.undo();
      },
      redo: () => {
        for (const step of steps) step.redo();
      },
    });
  }

  private removeTableStep(table: Table): Step {
    const index = this.tables.indexOf(table);
    const remove = () => {
      this.tables.splice(this.tables.indexOf(table), 1);
    };
    remove();
    return {
      undo: () => {
        this.tables.splice(index, 0, table);
      },
      redo: remove,
    };
  }

  /** ignore のテーブル（これから消すもの）の名前とは重なってよい */
  private uniqueTableName(base: string): string {
    const taken = (name: string) => this.tables.some((t) => t.name === name);
    let name = base;
    for (let n = 2; taken(name); n++) name = `${base} (${n})`;
    return name;
  }


  // ---- セル ----

  getEditText(tableId: string, row: number, columnId: string): string {
    const table = this.table(tableId);
    this.checkRow(table, row);
    const { column } = this.column(table, columnId);
    // 計算列のセルを直すときは、値ではなく列の数式を出す
    if (column.meta.formula !== undefined) return `=${column.meta.formula}`;
    const slot = table.viewSlot(row);
    return column.data.isNull(slot) ? "" : editText(column.meta, column.data.get(slot));
  }

  /**
   * 1つのセルに入力する。型に合わなければ EditError。addChoice なら選択肢にない値を選択肢に足す。
   * row が行数と同じなら新しい行を、columnId が null なら右端に新しい列を足して入力する（いつも見えている空の行・列）。
   * 型がまだ決まっていない列なら、入力した値から型を決める。
   * 「=」で始まる入力は数式：型がまだ決まっていない空の列（右端の空の列も）なら、その列を計算列にする。
   * テキストの列なら今までどおり文字として入れ、ほかの型の決まった列なら EditError（計算列の作り方を示す）。
   * 計算列なら、「=」で始まる入力でその列の数式を置き換える（ほかの入力は EditError）。
   */
  setCell(
    tableId: string,
    row: number,
    columnId: string | null,
    input: string,
    addChoice = false,
  ): { col: number; typeNotice: string | null } {
    const table = this.editable(tableId);
    const shownRows = table.viewCount();
    if (!Number.isInteger(row) || row < 0 || row > shownRows) throw new EditError(msg.workbook.rowNotFound);
    const existing = columnId === null ? null : this.column(table, columnId);
    // 空の行・列に何も入れなければ、何も変えない
    if (input.trim() === "" && (row === shownRows || existing === null)) {
      return { col: existing?.index ?? -1, typeNotice: null };
    }
    if (existing?.column.meta.formula !== undefined) {
      // 計算列のセルに「=」から入れたら、列の数式を置き換える（Excel で数式のセルを直すのと同じ。値は直接変えられない）
      if (FORMULA_START.test(input.trim())) return this.formulaFromCell(table, existing, input);
      throw new EditError(formulaCellMessage(existing.column.meta.name));
    }
    if (FORMULA_START.test(input.trim())) {
      if (existing === null || this.undecided(table, existing.column)) return this.formulaFromCell(table, existing, input);
      if (existing.column.meta.type !== "text") throw new EditError(formulaInCellMessage());
    }
    const steps: Step[] = [];
    try {
      // 下の空の行に入れたら、表の最後に行を足す（絞り込み中も、足した行は見せる）
      if (row === shownRows) steps.push(this.insertRowsStep(table, table.rowCount, 1));
      let column: TableColumn;
      let col: number;
      if (existing) {
        ({ column, index: col } = existing);
      } else {
        const added = this.insertColumnsStep(table, table.columns.length, 1);
        steps.push(added.step);
        column = added.columns[0]!;
        col = table.columns.length - 1;
      }
      const decided = this.undecided(table, column) ? this.decideTypeStep(table, column, [input]) : null;
      if (decided?.step) steps.push(decided.step);
      let parsed = parseInput(column.meta, input, this.context());
      if (!parsed.ok && parsed.notInChoices && addChoice) {
        const metaBefore = column.meta;
        const metaAfter = this.withNewChoice(column.meta, input.trim());
        column.meta = metaAfter;
        steps.push({ undo: () => (column.meta = metaBefore), redo: () => (column.meta = metaAfter) });
        parsed = parseInput(column.meta, input, this.context());
      }
      if (!parsed.ok) throw new EditError(parsed.message, parsed.notInChoices);
      const changes = new CellChanges(table);
      const slot = table.viewSlot(row);
      changes.record(column.data, slot, parsed.value);
      steps.push(changes);
      const command: Command = { label: msg.history.editCells, ...combine(steps) };
      // 行・列の追加、型や選択肢の変更を伴う場合は、取り消し時も全行を計算する。
      if (steps.length === 1) {
        command.cellEdit = { slot, columnId: column.meta.id, blankChanged: (changes.before[0] === null) !== (parsed.value === null) };
      }
      this.commit(command, table);
      return { col, typeNotice: typeNotice(decided ? [decided.decided] : []) };
    } catch (e) {
      combine(steps).undo();
      throw e;
    }
  }

  /**
   * 型がまだ決まっていない列（autoType で空の列）なら、入る値から型を決めて列を作り直す。
   * 決めなかったら null。型が今と同じなら step は null
   */
  private decideTypeStep(table: Table, column: TableColumn, values: readonly string[]): { step: Step | null; decided: Decided } | null {
    if (!column.meta.autoType) return null;
    // 以前の貼り付けで自動判定された選択肢は、候補外の値を貼るときだけ文字列に戻す。
    if (!table.isEmpty(column.data)) {
      if (column.meta.type !== "choice") return null;
      const labels = new Set(column.meta.options.map((option) => option.label));
      if (!values.some((value) => value.trim() && !labels.has(value.trim()))) return null;
      const before = { meta: column.meta, data: column.data };
      const next = convertColumn(table, table.columns.indexOf(column), "text", this.context());
      if (next.failures) return null;
      next.meta.width = before.meta.width;
      const step = {
        undo: () => { column.meta = before.meta; column.data = before.data; },
        redo: () => { column.meta = next.meta; column.data = next.data; },
      };
      step.redo();
      return { step, decided: { name: before.meta.name, type: "text" } };
    }
    const present = values.filter((v) => v.trim() !== "");
    if (present.length === 0) return null;
    const inferred = inferType(present, this.context(), "clipboard");
    const decided = { name: column.meta.name, type: inferred.type };
    const same =
      inferred.type === column.meta.type &&
      inferred.type !== "choice" &&
      inferred.format.currency === column.meta.format.currency;
    if (same) return { step: null, decided };
    const before = { meta: column.meta, data: column.data };
    const data = createColumn(inferred.type);
    data.ensureLength(table.slotCount);
    const after = {
      meta: { ...column.meta, type: inferred.type, format: inferred.format, options: inferred.options },
      data,
    };
    const apply = (state: { meta: ColumnMeta; data: Column }) => {
      column.meta = state.meta;
      column.data = state.data;
    };
    apply(after);
    return { step: { undo: () => apply(before), redo: () => apply(after) }, decided };
  }

  private withNewChoice(meta: ColumnMeta, label: string): ColumnMeta {
    if (meta.options.length >= MAX_CHOICES) {
      throw new EditError(msg.workbook.tooManyChoices(MAX_CHOICES.toLocaleString("ja-JP")));
    }
    const id = meta.options.reduce((max, o) => Math.max(max, o.id), 0) + 1;
    const color = CHOICE_COLOR_ORDER[meta.options.length % CHOICE_COLOR_ORDER.length]!;
    return { ...meta, autoType: false, options: [...meta.options, { id, label, color }] };
  }

  /**
   * 貼り付け。表の下や右にはみ出した分は行や列を足す。型に合わない値は入力せず数える。
   * 型がまだ決まっていない列は、貼り付ける値から型を決める
   */
  pasteCells(tableId: string, row: number, col: number, values: string[][], label: string = msg.history.paste, confirmed = false): PasteSummary {
    const table = this.editable(tableId);
    // 短い行の不足分も空欄として書き込むため、実際に処理する矩形で判定する。
    const width = values.reduce((w, r) => Math.max(w, r.length), 0);
    if (!confirmed && width * values.length > CLIPBOARD_CONFIRM_CELLS) {
      throw new EditError(msg.workbook.pasteTooMany(CLIPBOARD_CONFIRM_CELLS.toLocaleString("ja-JP")));
    }
    // 絞り込み中は、見えている行にだけ貼る（隠れた行を書き換えない）
    const shownRows = table.viewCount();
    if (row < 0 || row > shownRows || col < 0 || col > table.columns.length) {
      throw new EditError(msg.workbook.pasteOutside);
    }
    const ctx = this.context();
    const columnsAdded = Math.max(0, col + width - table.columns.length);
    const rowsAdded = Math.max(0, row + values.length - shownRows);
    const steps: Step[] = [];
    if (columnsAdded > 0) steps.push(this.insertColumnsStep(table, table.columns.length, columnsAdded).step);
    if (rowsAdded > 0) steps.push(this.insertRowsStep(table, table.rowCount, rowsAdded));
    const decided: Decided[] = [];
    for (let j = 0; j < width; j++) {
      const column = table.columns[col + j]!;
      if (!column.meta.autoType) continue;
      const d = this.decideTypeStep(table, column, values.map((line) => line[j] ?? ""));
      if (!d) continue;
      if (d.step) steps.push(d.step);
      decided.push(d.decided);
    }
    const changes = new CellChanges(table);
    const skipped = new Skipped();
    // 同じ日付・選択肢などが繰り返される表でも解析回数を抑える。長文は保持しない。
    const cache = table.columns.slice(col, col + width).map(({ meta }) =>
      values.length >= 1024 && meta.type !== "text" ? new Map<string, ReturnType<typeof parseInput>>() : null);
    let applied = 0;
    const previous = new Array<ReturnType<typeof parseInput>>(width);
    for (let i = 0; i < values.length; i++) {
      const slot = table.viewSlot(row + i);
      const line = values[i]!;
      for (let j = 0; j < width; j++) {
        const { meta, data } = table.columns[col + j]!;
        if (meta.formula !== undefined) {
          skipped.add({ message: formulaCellMessage(meta.name) }, table, row + i, meta.name);
          continue;
        }
        const input = line[j] ?? "";
        let parsed = i > 0 && input === (values[i - 1]![j] ?? "") ? previous[j] : cache[j]?.get(input);
        if (!parsed) {
          parsed = parseInput(meta, input, ctx);
          const seen = cache[j];
          if (seen && seen.size < 512 && input.length <= 64) seen.set(input, parsed);
        }
        previous[j] = parsed;
        if (!parsed.ok) {
          skipped.add(parsed, table, row + i, meta.name);
          continue;
        }
        // 追加行は insertRowsStep が同じスロットを外して戻すため、セル別の履歴は不要。
        if (row + i >= shownRows) data.set(slot, parsed.value);
        else changes.record(data, slot, parsed.value);
        applied++;
      }
    }
    if (changes.size) steps.push(changes);
    if (steps.length) this.commit({ label, ...combine(steps) }, table);
    return { applied, ...skipped.summary(), rowsAdded, columnsAdded, typeNotice: typeNotice(decided) };
  }

  /**
   * 置換で作った文字を、その列の型の値として読み込んで書く（1回の「元に戻す」にまとめる）。
   * 型に合わない文字と、選択肢にない文字は書かずに数える（選択肢は勝手に増やさない）。置き換えて空になったセルは空にする
   */
  applyReplacements(
    tableId: string,
    edits: readonly { col: number; row: number; text: string }[],
    label: string,
  ): { applied: number; rejected: number; firstError: string | null; tooLong: number; firstTooLong: string | null } {
    const table = this.editable(tableId);
    const ctx = this.context();
    const changes = new CellChanges(table);
    const skipped = new Skipped();
    for (const { col, row, text } of edits) {
      const column = table.columns[col];
      if (!column || row < 0 || row >= table.viewCount()) continue;
      if (column.meta.formula !== undefined) {
        skipped.add({ message: formulaCellMessage(column.meta.name) }, table, row, column.meta.name);
        continue;
      }
      const parsed = parseInput(column.meta, text, ctx);
      if (!parsed.ok) {
        skipped.add(parsed, table, row, column.meta.name);
        continue;
      }
      changes.record(column.data, table.viewSlot(row), parsed.value);
    }
    if (changes.size > 0) this.commit({ label, undo: () => changes.undo(), redo: () => changes.redo() }, table);
    return { applied: changes.size, ...skipped.summary() };
  }

  /**
   * 範囲のセルすべてに、今日の日付（kind = "date"）か今の日時（"datetime"）を入れる。値は画面側の時計で作って渡す
   * （now.date は 2026-12-06、now.datetime は 2026-12-06 14:30:05）。
   * 日付の列には日付だけ、日時の列には今日の日付なら 0:00 を入れる。時刻の列には今の日時の時刻だけを入れる。
   * 今の日時は、ミリ秒まで見せる列ならミリ秒まで、ほかは秒まで。型の決まっていない列は、入れた値で日付か日時の列になる。
   * ほかの型の列が範囲にあれば、何も入れずに理由を返す（日付を文字や数として入れないように）
   */
  nowLine(tableId: string, cellRange: CellRange, kind: "date" | "datetime", now: NowText): string[] {
    const table = this.editable(tableId);
    const { rowStart, rowEnd, colStart, colEnd } = cellRange;
    if (rowStart < 0 || colStart < 0 || rowEnd <= rowStart || colEnd <= colStart || rowStart > table.viewCount() || colStart > table.columns.length) {
      throw new EditError(msg.workbook.insertOutside);
    }
    const what = kind === "date" ? msg.types.date : msg.types.datetime;
    const line: string[] = [];
    for (let c = colStart; c < colEnd; c++) {
      const column = table.columns[c];
      // 右端の空の列と、型がまだ決まっていない列は、入れた値で型を決める
      if (column?.meta.formula !== undefined) throw new EditError(formulaCellMessage(column!.meta.name));
      if (!column || (column.meta.autoType && table.isEmpty(column.data))) line.push(kind === "date" ? now.date : now.datetime);
      else if (column.meta.type === "date") line.push(now.date);
      else if (column.meta.type === "time" && kind === "datetime") line.push(nowTimeFor(column.meta.format, now));
      else if (column.meta.type === "datetime") line.push(kind === "date" ? now.date : nowFor(column.meta.format, now));
      else {
        throw new EditError(
          msg.workbook.cantInsertDate(column.meta.name, TYPE_LABELS[column.meta.type], what),
        );
      }
    }
    return line;
  }

  insertNow(tableId: string, cellRange: CellRange, kind: "date" | "datetime", now: NowText): PasteSummary {
    const { rowStart, rowEnd, colStart } = cellRange;
    const line = this.nowLine(tableId, cellRange, kind, now);
    const values = Array.from({ length: rowEnd - rowStart }, () => line);
    return this.pasteCells(tableId, rowStart, colStart, values, kind === "date" ? msg.history.insertToday : msg.history.insertNow);
  }

  private clampRange(table: Table, r: CellRange): CellRange {
    return {
      rowStart: Math.max(0, r.rowStart),
      rowEnd: Math.min(table.viewCount(), r.rowEnd),
      colStart: Math.max(0, r.colStart),
      colEnd: Math.min(table.columns.length, r.colEnd),
    };
  }

  clearCells(tableId: string, cellRange: CellRange): void {
    const table = this.editable(tableId);
    const r = this.clampRange(table, cellRange);
    const changes = new CellChanges(table);
    const formulas = table.columns.slice(r.colStart, r.colEnd).filter((c) => c.meta.formula !== undefined);
    if (formulas.length > 0 && formulas.length === r.colEnd - r.colStart) throw new EditError(formulaCellMessage(formulas[0]!.meta.name));
    for (let c = r.colStart; c < r.colEnd; c++) {
      if (table.columns[c]!.meta.formula !== undefined) continue;
      const data = table.columns[c]!.data;
      for (let row = r.rowStart; row < r.rowEnd; row++) {
        const slot = table.viewSlot(row);
        if (!data.isNull(slot)) changes.record(data, slot, null);
      }
    }
    if (changes.size === 0) return;
    this.commit({ label: msg.history.clearCells, undo: () => changes.undo(), redo: () => changes.redo() }, table);
  }

  /** 健康診断と同じ表示行だけを対象にし、入力規則の確認と書き込みで同じ値を使う。 */
  *trimmedCells(tableId: string, columnId: string): Generator<[number, string]> {
    const table = this.editable(tableId);
    const { meta, data } = this.column(table, columnId).column;
    if (meta.type !== "text" || meta.formula !== undefined) return;
    for (let row = 0; row < table.viewCount(); row++) {
      const slot = table.viewSlot(row);
      if (data.isNull(slot)) continue;
      const value = data.get(slot) as string;
      const text = value.trim();
      if (text !== value) yield [slot, text];
    }
  }

  trimEdgeSpace(tableId: string, columnId: string): void {
    const table = this.editable(tableId);
    const { data } = this.column(table, columnId).column;
    const changes = new CellChanges(table);
    for (const [slot, text] of this.trimmedCells(tableId, columnId)) changes.record(data, slot, text || null);
    if (changes.size > 0) this.commit({ label: msg.filter.kinds.edgeSpace, undo: () => changes.undo(), redo: () => changes.redo() }, table);
  }

  // 連続データとデコードは、規則がある列だけ書き込み前に変更予定の値を列挙する。
  *generatedInputs(tableId: string, range: CellRange, col: number, operation: "fillDown" | "decodeUrls"): Generator<string> {
    const table = this.editable(tableId);
    const r = this.clampRange(table, range);
    const { meta, data } = table.columns[col]!;
    if (operation === "decodeUrls") {
      if (meta.type !== "text") return;
      for (let row = r.rowStart; row < r.rowEnd; row++) {
        const slot = table.viewSlot(row);
        if (data.isNull(slot)) continue;
        const result = decodeWebAddress(data.get(slot) as string);
        if (result !== "unchanged" && result !== "failed") yield result;
      }
      return;
    }
    if (r.rowEnd <= r.rowStart || r.rowEnd >= table.viewCount()) return;
    const source = [];
    for (let row = r.rowStart; row < r.rowEnd; row++) source.push(data.value(table.viewSlot(row)));
    try {
      const series = makeSeries(meta, source);
      for (let row = r.rowEnd; row < table.viewCount(); row++) {
        const value = series.at(row - r.rowEnd);
        if (value !== null && data.value(table.viewSlot(row)) !== value) yield editText(meta, value);
      }
    } catch (e) {
      if (e instanceof SeriesError) throw new EditError(e.message);
      throw e;
    }
  }

  /**
   * 選んだ範囲のテキストの列で、値の全体が Web のアドレスのセルの %xx（日本語など ASCII 以外の文字だけ）を読める形に戻す
   * （shared/links.ts の decodeWebAddress）。UTF-8 として読めないセルは変えずに数える。1回で元に戻せる
   */
  decodeUrls(tableId: string, cellRange: CellRange): { decoded: number; failed: number; firstFailed: string | null } {
    const table = this.editable(tableId);
    const r = this.clampRange(table, cellRange);
    const changes = new CellChanges(table);
    let failed = 0;
    let firstFailed: string | null = null;
    for (let c = r.colStart; c < r.colEnd; c++) {
      const { meta, data } = table.columns[c]!;
      if (meta.type !== "text" || meta.formula !== undefined) continue;
      for (let row = r.rowStart; row < r.rowEnd; row++) {
        const slot = table.viewSlot(row);
        if (data.isNull(slot)) continue;
        const result = decodeWebAddress(data.get(slot) as string);
        if (result === "unchanged") continue;
        if (result === "failed") {
          failed++;
          firstFailed ??= msg.workbook.cellAt((table.viewPosition(row) + 1).toLocaleString("ja-JP"), meta.name);
          continue;
        }
        changes.record(data, slot, result);
      }
    }
    if (changes.size > 0) this.commit({ label: msg.history.decode, undo: () => changes.undo(), redo: () => changes.redo() }, table);
    return { decoded: changes.size, failed, firstFailed };
  }

  /**
   * 選んだ範囲（縦に続いたセル）の値の続きを、その下から表の最後の行まで入れる（列ごとに。決め方は types/series.ts）。
   * 絞り込み中は見えている行だけに入れる。下に値の入ったセルがあれば、overwrite でなければ何も変えずにその数を返す
   */
  fillDown(tableId: string, cellRange: CellRange, overwrite: boolean): { filled: number; overwrite: number } {
    const table = this.editable(tableId);
    const r = this.clampRange(table, cellRange);
    const shown = table.viewCount();
    if (r.rowEnd <= r.rowStart || r.colEnd <= r.colStart) throw new EditError(msg.workbook.fillChooseCells);
    if (r.rowEnd >= shown) throw new EditError(msg.workbook.fillNoRowsBelow);
    const columns = table.columns.slice(r.colStart, r.colEnd);
    const formula = columns.find((c) => c.meta.formula !== undefined);
    if (formula) throw new EditError(formulaCellMessage(formula.meta.name));
    const sourceSlots: number[] = [];
    for (let row = r.rowStart; row < r.rowEnd; row++) sourceSlots.push(table.viewSlot(row));
    if (columns.every((c) => sourceSlots.every((slot) => c.data.isNull(slot)))) {
      throw new EditError(msg.workbook.fillNoValues);
    }
    // 上書きする値のあるセルを数える
    let existing = 0;
    for (const { data } of columns) {
      for (let row = r.rowEnd; row < shown; row++) if (!data.isNull(table.viewSlot(row))) existing++;
    }
    if (existing > 0 && !overwrite) return { filled: 0, overwrite: existing };
    const changes = new CellChanges(table);
    try {
      for (const { meta, data } of columns) {
        const series = makeSeries(meta, sourceSlots.map((slot) => data.value(slot)));
        for (let row = r.rowEnd, k = 0; row < shown; row++, k++) {
          const slot = table.viewSlot(row);
          const value = series.at(k);
          if (data.value(slot) !== value) changes.record(data, slot, value);
        }
      }
    } catch (e) {
      changes.undo();
      if (e instanceof SeriesError) throw new EditError(e.message);
      throw e;
    }
    const filled = (shown - r.rowEnd) * columns.length;
    if (changes.size > 0) this.commit({ label: msg.history.fillSeries, undo: () => changes.undo(), redo: () => changes.redo() }, table);
    return { filled, overwrite: 0 };
  }

  /** 範囲の値をタブ区切りのテキストにする（真偽値は TRUE / FALSE） */
  copyCells(tableId: string, cellRange: CellRange, confirmed = false): string {
    const table = this.table(tableId);
    const r = this.clampRange(table, cellRange);
    const cells = Math.max(0, r.rowEnd - r.rowStart) * Math.max(0, r.colEnd - r.colStart);
    if (!confirmed && cells > CLIPBOARD_CONFIRM_CELLS) {
      throw new EditError(msg.workbook.copyTooMany(CLIPBOARD_CONFIRM_CELLS.toLocaleString("ja-JP")));
    }
    const readers = table.columns.slice(r.colStart, r.colEnd).map((column) => clipboardColumn(table, column, false));
    const rows: string[] = [];
    const single = readers.length === 1;
    const line: string[] = [];
    for (let row = r.rowStart; row < r.rowEnd; row++) {
      const slot = table.viewSlot(row);
      for (let c = 0; c < readers.length; c++) {
        line[c] = quoteTsv(readers[c]!(slot), single && r.rowEnd - r.rowStart > 1);
      }
      rows.push(line.join("\t"));
    }
    if (single && line[0] === "") rows.push("");
    return rows.join("\n");
  }

  // ---- 行 ----

  addRows(tableId: string, at: number, count: number): void {
    const table = this.editable(tableId);
    const shownRows = table.viewCount();
    if (!Number.isInteger(count) || count < 1 || at < 0 || at > shownRows) {
      throw new EditError(msg.workbook.badRowPosition);
    }
    // 見えている at 行目の前（絞り込み中は、その行の表示順の位置の前。いちばん下なら表の最後）
    const position = at < shownRows ? table.viewPosition(at) : table.rowCount;
    const step = this.insertRowsStep(table, position, count);
    // 空の行を足すだけなら内容は変わらない。ただし、計算列が値を入れた行はファイルに入るので、計算し直してから決める
    const rows = range(position, position + count);
    this.commit({ label: msg.history.addRows(count, count.toLocaleString("ja-JP")), ...step }, table, () => rows.every((r) => this.isBlankRow(table, r)));
  }

  private insertRowsStep(table: Table, at: number, count: number): Step {
    const first = table.allocateSlots(count);
    const slots = range(first, first + count);
    table.insertRows(at, slots);
    return {
      undo: () => table.removeRows(range(at, at + count)),
      redo: () => table.insertRows(at, slots),
    };
  }

  /** 見出しが混ざってテキストになった列を、残りの値をすべて変換できる場合だけ変更する。 */
  private inferAfterHeader(table: Table, column: TableColumn): Step | null {
    const { meta, data } = column;
    if (!meta.autoType || meta.type !== "text" || meta.formula !== undefined || meta.validation) return null;
    const values: string[] = [];
    for (let row = 0; row < table.rowCount; row++) {
      const value = data.value(table.slot(row));
      // 選択肢を推定しないため、連続する同じ値は型の判定に1回だけ使う。
      if (typeof value === "string" && value !== values[values.length - 1]) values.push(value);
    }
    const ctx = this.context();
    const inferred = inferType(values, ctx, "clipboard");
    if (inferred.type === "text") return null;
    const next = { ...meta, type: inferred.type, format: inferred.format, options: inferred.options };
    const converted = createColumn(next.type);
    converted.ensureLength(table.slotCount);
    let previous: string | undefined;
    let parsedValue: CellRaw;
    for (let row = 0; row < table.rowCount; row++) {
      const slot = table.slot(row);
      const value = data.value(slot);
      if (value === null) continue;
      if (typeof value !== "string") return null;
      if (value !== previous) {
        const parsed = parseInput(next, value, ctx);
        if (!parsed.ok || parsed.value === null) return null;
        parsedValue = parsed.value;
        previous = value;
      }
      converted.set(slot, parsedValue!);
    }
    try {
      return this.changeTypeStep(table, column, next, converted);
    } catch (error) {
      // 参照している数式が成立しなくなる場合は、元の型を保つ。
      if (error instanceof EditError) return null;
      throw error;
    }
  }

  /** 列名、参照式、先頭行、型をまとめて元に戻す。型を変更した列数を返す。 */
  promoteHeaders(tableId: string): number {
    const table = this.editable(tableId);
    if (table.filtered || table.dataRows() === 0) throw new EditError(msg.commands.cannotPromoteHeaders);
    const slot = table.slot(0);
    const labels = table.columns.map(({ meta, data }) => {
      const raw = data.value(slot);
      return raw === null ? "" : editText(meta, raw).trim();
    });
    // 空欄の列名を先に確保し、同名の見出しには CSV と同じ形式の連番を付ける。
    const used = new Set(table.columns.filter((_, i) => !labels[i]).map((c) => c.meta.name));
    const names = new Map<string, string>();
    table.columns.forEach(({ meta }, i) => {
      const base = labels[i];
      if (!base) return;
      let name = base;
      for (let n = 2; used.has(name); n++) name = base + " (" + n + ")";
      used.add(name);
      if (name !== meta.name) names.set(meta.name, name);
    });
    const steps: Step[] = [];
    if (names.size) {
      for (const owner of this.tables) {
        const scope = { name: table.name, own: owner === table };
        for (const column of owner.columns) {
          const before = column.meta;
          const name = scope.own ? names.get(before.name) : undefined;
          const renamed = name ? { ...before, name, width: headerFitWidth(name, before.width) } : before;
          const after = rewriteFormulas(renamed, (source) => renameColumnsInFormula(source, names, scope));
          if (after === before) continue;
          steps.push({ undo: () => (column.meta = before), redo: () => (column.meta = after) });
        }
      }
    }
    for (const step of steps) step.redo();
    steps.push(this.removeRowsStep(table, [0]));
    let changed = 0;
    for (const column of table.columns) {
      const step = this.inferAfterHeader(table, column);
      if (step) {
        steps.push(step);
        changed++;
      }
    }
    this.commit({ label: msg.commands.promoteHeaders, ...combine(steps) }, table);
    return changed;
  }

  deleteRows(tableId: string, start: number, end: number): void {
    const table = this.editable(tableId);
    // 絞り込み中は、見えている行だけを消す（隠れた行は消さない）
    const rows = range(Math.max(0, start), Math.min(table.viewCount(), end)).map((r) => table.viewPosition(r));
    if (rows.length === 0) return;
    const neutral = rows.every((r) => this.isBlankRow(table, r));
    this.commit({
      label: msg.history.deleteRows(rows.length, rows.length.toLocaleString("ja-JP")),
      neutral,
      ...this.removeRowsStep(table, rows),
    }, table);
  }

  /**
   * 重複している行（columnIds の列の値がすべて同じ行が上にある行）の、表示順の位置。テーブル全体を見る（絞り込みによらない）。
   * 比べられるのは入力の列だけ（計算列は入力の列から決まるので比べない）
   */
  private duplicateArgs(table: Table, columnIds: string[]): Parameters<typeof scanPositions> {
    if (columnIds.length === 0) throw new EditError(msg.workbook.chooseDuplicateColumns);
    const seen = new Set<string>();
    const columns = columnIds.map((id) => {
      const { column } = this.column(table, id);
      if (column.meta.formula !== undefined) throw new EditError(msg.workbook.duplicateFormulaColumn(column.meta.name));
      if (seen.has(id)) throw new EditError(msg.workbook.sortColumnTwice(column.meta.name));
      seen.add(id);
      return { type: column.meta.type, data: column.data };
    });
    return [table.order, table.rowCount, columns, (position) => table.isBlankRow(position)];
  }

  async previewDuplicates(tableId: string, columnIds: string[], pause: () => Promise<void>, signal?: AbortSignal) {
    const table = this.table(tableId);
    const scan = scanPositions(...this.duplicateArgs(table, columnIds));
    let step = scan.next();
    while (!step.done) {
      await pause();
      signal?.throwIfAborted();
      step = scan.next();
    }
    return { duplicates: step.value.length, remaining: table.rowCount - step.value.length };
  }

  /** 重複している行の数と、消したあとに残る行の数（消す前に見せる） */
  countDuplicates(tableId: string, columnIds: string[]): { duplicates: number; remaining: number } {
    const table = this.table(tableId);
    const duplicates = duplicatePositions(...this.duplicateArgs(table, columnIds)).length;
    return { duplicates, remaining: table.rowCount - duplicates };
  }

  /** 重複している行を消す（今の並びで一番上の行を残す）。消した行の数を返す。元に戻すと元の位置に戻る */
  removeDuplicates(tableId: string, columnIds: string[]): number {
    const table = this.editable(tableId);
    const rows = duplicatePositions(...this.duplicateArgs(table, columnIds));
    if (rows.length === 0) return 0;
    this.commit({
      label: msg.history.removeDuplicates(rows.length.toLocaleString("ja-JP")),
      neutral: rows.every((r) => this.isBlankRow(table, r)),
      ...this.removeRowsStep(table, rows),
    }, table);
    return rows.length;
  }

  /** 表示順の位置 rows（昇順）の行を消す */
  private removeRowsStep(table: Table, rows: number[]): Step {
    const slots = table.removeRows(rows);
    return {
      undo: () => table.restoreRows(rows, slots),
      redo: () => table.removeRows(rows),
    };
  }

  /**
   * keys の列の値で、テーブル全体の行を並べ替える（その時の1回だけ。元に戻すと前の順に戻る）。
   * 1つ目の列で並べ、同じ値の行は2つ目の列で、…
   */
  sortRows(tableId: string, keys: SortKey[], workers?: WorkerGroup): void | Promise<void> {
    const table = this.editable(tableId);
    if (keys.length === 0) throw new EditError(msg.workbook.chooseSortColumn);
    const seen = new Set<string>();
    const columns = keys.map((key) => {
      if (key.direction !== "asc" && key.direction !== "desc") throw new EditError(msg.workbook.badSortDirection);
      const { index, column } = this.column(table, key.columnId);
      if (seen.has(key.columnId)) throw new EditError(msg.workbook.sortColumnTwice(column.meta.name));
      seen.add(key.columnId);
      return { index, name: column.meta.name };
    });
    const before = table.order.slice(0, table.rowCount);
    const markBefore = table.sorted();
    const finish = (after: Uint32Array) => {
      const markAfter = keys.map((k) => ({ columnId: k.columnId, direction: k.direction }));
      const apply = () => {
        table.setOrder(after);
        table.markSorted(markAfter);
      };
      apply();
      this.commit({
        label: sortLabel(keys.map((k, i) => ({ name: columns[i]!.name, direction: k.direction }))),
        undo: () => {
          table.setOrder(before);
          table.markSorted(markBefore);
        },
        redo: apply,
      }, table);
    };
    if (workers && workers.concurrency >= 2) {
      const inputs = keys.map((k, i) => ({ ...table.columns[columns[i]!.index]!, direction: k.direction }));
      return sortOrderParallel(table.order, table.rowCount, inputs, workers).then(finish);
    }
    finish(table.sortedOrder(keys.map((k, i) => ({ columnIndex: columns[i]!.index, direction: k.direction }))));
  }

  // ---- 列 ----

  /** at 列目の前に、空の列を count 列足す。型は最初に入力した値で決める。足した列の id を返す */
  addColumns(tableId: string, at: number, count: number): string[] {
    const table = this.editable(tableId);
    if (!Number.isInteger(count) || count < 1) throw new EditError(msg.workbook.badColumnCount);
    const { columns, step } = this.insertColumnsStep(table, at, count);
    this.commit({ label: msg.history.addColumns(count, count.toLocaleString("ja-JP")), neutral: true, ...step }, table);
    return columns.map((c) => c.meta.id);
  }

  private insertColumnsStep(table: Table, at: number, count: number): { columns: TableColumn[]; step: Step } {
    if (table.columns.length + count > MAX_COLUMNS) {
      throw new EditError(msg.workbook.tooManyColumns(MAX_COLUMNS.toLocaleString("ja-JP")));
    }
    const index = Math.max(0, Math.min(at, table.columns.length));
    const names = new Set(table.columns.map((c) => c.meta.name));
    const columns: TableColumn[] = [];
    let n = table.columns.length + 1;
    for (let k = 0; k < count; k++) {
      while (names.has(defaultColumnName(n))) n++;
      names.add(defaultColumnName(n));
      const meta: ColumnMeta = {
        id: table.newColumnId(),
        name: defaultColumnName(n),
        type: "text",
        format: { ...DEFAULT_FORMAT },
        options: [],
        width: headerFitWidth(defaultColumnName(n), NEW_COLUMN_WIDTH),
        autoType: true,
      };
      const data = createColumn(meta.type);
      data.ensureLength(table.slotCount);
      columns.push({ meta, data });
    }
    const frozenBefore = table.frozenColumns;
    const add = () => {
      table.columns.splice(index, 0, ...columns);
      if (index < frozenBefore) table.frozenColumns = frozenBefore + count;
    };
    add();
    return {
      columns,
      step: {
        undo: () => {
          table.columns.splice(index, count);
          table.frozenColumns = frozenBefore;
        },
        redo: add,
      },
    };
  }

  /** 列を消す。すべての列は消せない（テーブルごと消すのは deleteTable） */
  deleteColumns(tableId: string, columnIds: readonly string[]): void {
    const table = this.editable(tableId);
    const targets = [...new Set(columnIds)].map((id) => this.column(table, id)).sort((a, b) => a.index - b.index);
    if (targets.length === 0) return;
    if (targets.length >= table.columns.length) {
      throw new EditError(msg.workbook.cantDeleteAllColumns);
    }
    // 残す計算列の数式・集計行の式で使っている列は消せない（ほかのテーブルの LOOKUP・EXISTS で使っている列も）
    const removing = new Set(targets.map((t) => t.column.meta.id));
    for (const t of targets) {
      const foreign = foreignUsersOf(this.tables, table, t.column.meta.id);
      if (foreign.length > 0) {
        const names = foreign.slice(0, 3).map((u) => msg.workbook.usedByColumn(u.table.name, u.column.meta.name)).join(msg.workbook.listSeparator);
        throw new EditError(msg.workbook.columnUsedByOtherTables(t.column.meta.name, foreign.length, names, foreign.length > 3));
      }
      const user = table.columns.find((c) => !removing.has(c.meta.id) && c.meta.formula !== undefined && dependentsOf(table, t.column.meta.id).has(c.meta.id));
      if (user) {
        throw new EditError(msg.workbook.usedInFormula(t.column.meta.name, user.meta.name));
      }
      const summaryUser = table.columns.find(
        (c) => !removing.has(c.meta.id) && c.meta.summaryFormula !== undefined && referencedNames(c.meta.summaryFormula).includes(t.column.meta.name),
      );
      if (summaryUser) {
        throw new EditError(
          msg.workbook.usedInSummary(t.column.meta.name, summaryUser.meta.name),
        );
      }
    }
    const neutral = this.neverInFile(table, targets.map((t) => t.column));
    this.commit({
      label: msg.history.deleteColumns(targets.length, targets.length.toLocaleString("ja-JP")),
      neutral,
      ...this.removeColumnsStep(table, targets),
    }, table);
  }

  /** 列を消す。targets は左から順 */
  private removeColumnsStep(table: Table, targets: readonly { column: TableColumn; index: number }[]): Step {
    const frozenBefore = table.frozenColumns;
    const frozenAfter = frozenBefore - targets.filter((t) => t.index < frozenBefore).length;
    const remove = () => {
      for (let i = targets.length - 1; i >= 0; i--) table.columns.splice(targets[i]!.index, 1);
      table.frozenColumns = frozenAfter;
    };
    remove();
    return {
      undo: () => {
        for (const t of targets) {
          table.columns.splice(t.index, 0, t.column);
        }
        table.frozenColumns = frozenBefore;
      },
      redo: remove,
    };
  }

  /**
   * 続いた列（左から start 番目から count 列）を、ほかの列のあいだの to 番目（移す列を除いて数えた位置。0 は左端）へ移す。
   * 固定する列の数は変えない（固定した範囲へ入れた列は固定され、外へ出した列は固定が外れる）
   */
  moveColumns(tableId: string, start: number, count: number, to: number): void {
    const table = this.editable(tableId);
    const n = table.columns.length;
    if (!Number.isInteger(start) || !Number.isInteger(count) || !Number.isInteger(to) || count < 1 || start < 0 || start + count > n) {
      throw new Error(msg.workbook.badMoveRange);
    }
    if (to < 0 || to > n - count) throw new Error(msg.workbook.badMoveTarget);
    if (to === start) return;
    const apply = (from: number, at: number) => {
      const moved = table.columns.splice(from, count);
      table.columns.splice(at, 0, ...moved);
    };
    apply(start, to);
    const neutral = this.neverInFile(table, table.columns.slice(to, to + count));
    this.commit({
      label: msg.history.moveColumns(count, count.toLocaleString("ja-JP")),
      neutral,
      undo: () => apply(to, start),
      redo: () => apply(start, to),
    }, table);
  }

  /** 列名・書式・幅・選択肢・「グループ化」を変える。幅と「グループ化」だけの変更は元に戻す記録に残さない */
  updateColumn(tableId: string, columnId: string, changes: ColumnChanges): void {
    // 幅・「グループ化」・集計は見た目だけの設定なので、読み取り専用のテーブルでも変えられる
    const lookOnly = Object.keys(changes).every((k) => k === "width" || k === "hideRepeats" || k === "summary");
    const table = lookOnly ? this.table(tableId) : this.editable(tableId);
    const { column } = this.column(table, columnId);
    const before = column.meta;
    const after: ColumnMeta = { ...before };

    if (changes.validation === null) delete after.validation;
    else if (changes.validation !== undefined) {
      const error = ruleError(changes.validation, before);
      if (error) throw new EditError(error);
      after.validation = { ...changes.validation };
      if (changes.validation.kind === "number") after.autoType = false;
    }
    if (changes.name !== undefined) {
      const name = changes.name.trim();
      if (name === "") throw new EditError(msg.workbook.enterColumnName);
      if (table.columns.some((c) => c !== column && c.meta.name === name)) {
        throw new EditError(msg.workbook.duplicateColumnName(name));
      }
      after.name = name;
    }
    if (changes.width !== undefined) {
      after.width = clampWidth(changes.width);
    }
    if (changes.hideRepeats !== undefined) {
      if (changes.hideRepeats) after.hideRepeats = true;
      else delete after.hideRepeats;
    }
    if (changes.summary !== undefined) {
      if (changes.summary === null) delete after.summary;
      else {
        if (!summaryKindsFor(before.type).includes(changes.summary)) {
          throw new EditError(msg.workbook.summaryNotAllowed(before.name, TYPE_LABELS[before.type]));
        }
        after.summary = changes.summary;
      }
      // 一覧から選んだら、集計の式はやめる（集計はどちらか1つ）
      delete after.summaryFormula;
    }
    if (changes.format !== undefined) {
      const decimals = changes.format.decimals;
      if (decimals !== null && (!Number.isInteger(decimals) || decimals < 0 || decimals > 10)) {
        throw new EditError(msg.workbook.badDecimals);
      }
      after.format = { ...changes.format };
    }
    const cleared = new CellChanges(table);
    if (changes.options !== undefined) {
      const labels = new Set<string>();
      for (const o of changes.options) {
        const label = o.label.trim();
        if (label === "") throw new EditError(msg.workbook.enterChoiceName);
        if (labels.has(label)) throw new EditError(msg.workbook.duplicateChoice(label));
        labels.add(label);
      }
      if (changes.options.length > MAX_CHOICES) throw new EditError(msg.workbook.tooManyChoices(MAX_CHOICES.toLocaleString("ja-JP")));
      if (before.type === "choice") after.autoType = false;
      after.options = changes.options.map((o) => ({ ...o, label: o.label.trim() }));
      // 消した選択肢を使っていたセルは空値にする
      const kept = new Set(after.options.map((o) => o.id));
      const removed = before.options.filter((o) => !kept.has(o.id));
      if (removed.length > 0 && before.type === "choice") {
        const removedIds = new Set(removed.map((o) => o.id));
        for (let r = 0; r < table.rowCount; r++) {
          const slot = table.slot(r);
          if (!column.data.isNull(slot) && removedIds.has(column.data.get(slot) as number)) {
            cleared.record(column.data, slot, null);
          }
        }
      }
    }
    // 列名を変えたら、その列を使っている数式（計算列の数式と集計行の式。この列の集計の式も）の中の名前も書き換える
    const rewritten: { column: TableColumn; before: ColumnMeta; after: ColumnMeta }[] = [];
    if (after.name !== before.name) {
      // ほかのテーブルの数式では、テーブル名を付けて書いたもの（商品[単価]）だけを書き換える
      const rename = (source: string, own: boolean) => renameColumnInFormula(source, before.name, after.name, { name: table.name, own });
      for (const t of this.tables) {
        for (const c of t.columns) {
          if (c === column) continue;
          const next = rewriteFormulas(c.meta, (source) => rename(source, t === table));
          if (next !== c.meta) rewritten.push({ column: c, before: c.meta, after: next });
        }
      }
      if (after.summaryFormula !== undefined) after.summaryFormula = rename(after.summaryFormula, true);
      if (after.formula !== undefined) after.formula = rename(after.formula, true);
    }
    column.meta = after;
    for (const r of rewritten) r.column.meta = r.after;
    // 幅と「グループ化」は見た目だけの設定なので、元に戻す記録に残さない（列の固定と同じ）
    const onlyView = Object.keys(changes).every((k) => k === "width" || k === "hideRepeats");
    if (onlyView) {
      if (after.width !== before.width || after.hideRepeats !== before.hideRepeats) this.changedView();
      return;
    }
    this.commit({
      label: Object.keys(changes).every((k) => k === "summary") ? msg.history.changeSummary : msg.history.changeColumnSettings,
      undo: () => {
        cleared.undo();
        column.meta = before;
        for (const r of rewritten) r.column.meta = r.before;
      },
      redo: () => {
        column.meta = after;
        for (const r of rewritten) r.column.meta = r.after;
        cleared.redo();
      },
    }, lookOnly ? null : table);
  }

  /** 列の、選べる集計すべての結果（集計の一覧に、選んだら出る値を並べるため。絞り込み中は見えている行だけ） */
  summaryPreview(tableId: string, columnId: string): Partial<Record<SummaryKind, SummaryResult>> {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    return allSummaries(table, column, table.dataRows());
  }

  countChoiceUse(tableId: string, columnId: string, optionId: number): number {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    let count = 0;
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.slot(r);
      if (!column.data.isNull(slot) && column.data.get(slot) === optionId) count++;
    }
    return count;
  }

  /** 列の中で、見た目の幅が広そうな値（query/widest.ts） */
  widestTexts(tableId: string, columnId: string): string[] {
    const table = this.table(tableId);
    return widestTexts(table, this.column(table, columnId).column);
  }

  /** 列の幅をまとめて変える。見た目だけの設定なので、読み取り専用のテーブルでも変えられ、元に戻す記録にも残さない */
  setColumnWidths(tableId: string, widths: readonly ColumnWidth[], initial = false): void {
    const table = this.table(tableId);
    let changed = false;
    for (const { columnId, width } of widths) {
      const column = table.columns.find((c) => c.meta.id === columnId);
      // 測っているあいだに消えた列は飛ばす
      if (!column || column.meta.width === clampWidth(width)) continue;
      column.meta = { ...column.meta, width: clampWidth(width) };
      changed = true;
    }
    // 読み込み時に決めた初期幅は利用者による表示変更に含めない。
    if (changed && !initial) this.changedView();
  }

  previewTypeChange(tableId: string, columnId: string, type: ColumnType): TypeChangePreview {
    const table = this.table(tableId);
    const { index } = this.column(table, columnId);
    const { failures, examples, timesDropped, datesDropped, rounded } = convertColumn(table, index, type, this.context());
    return { failures, examples, timesDropped, datesDropped, rounded };
  }

  /** 型を変える。変換できない値は空値にする（確認は画面側で previewTypeChange を使って行う） */
  changeType(tableId: string, columnId: string, type: ColumnType): void {
    const table = this.editable(tableId);
    const { index, column } = this.column(table, columnId);
    if (column.meta.formula !== undefined) {
      throw new EditError(msg.workbook.formulaDecidesType(column.meta.name));
    }
    if (column.meta.type === type) {
      // 値から型を決める列で、今と同じ型を選んだら、その型に決める
      if (!column.meta.autoType) return;
      const before = column.meta;
      const after = { ...before, autoType: false };
      column.meta = after;
      this.commit({ label: msg.history.changeType, undo: () => (column.meta = before), redo: () => (column.meta = after) }, table);
      return;
    }
    if (column.meta.validation?.kind === "number" && type !== "number" && type !== "currency") {
      throw new EditError(msg.validation.removeFirst);
    }
    const conversion = convertColumn(table, index, type, this.context());
    // 利用者が選んだ型なので、これからは値から決め直さない
    const step = this.changeTypeStep(table, column, { ...conversion.meta, autoType: false }, conversion.data);
    this.commit({ label: msg.history.changeType, ...step }, table);
  }

  private changeTypeStep(table: Table, column: TableColumn, meta: ColumnMeta, data: Column): Step {
    const before = { meta: column.meta, data: column.data };
    const after = { meta, data };
    const type = meta.type;
    const apply = (state: { meta: ColumnMeta; data: Column }) => {
      column.meta = state.meta;
      column.data = state.data;
    };
    apply(after);
    // この列を使っている数式が成り立たなくなるなら、型を変えない
    const today = todayDays();
    for (const id of dependentsOf(table, column.meta.id)) {
      const user = table.columns.find((c) => c.meta.id === id)!;
      try {
        checkFormula(table, user, user.meta.formula!, today, this.constants, this.tables);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        apply(before);
        throw new EditError(msg.workbook.typeUsedInFormula(column.meta.name, user.meta.name, TYPE_LABELS[type], e.message));
      }
    }
    // ほかのテーブルの数式（LOOKUP・EXISTS）が成り立たなくなるときも変えない
    for (const user of foreignUsersOf(this.tables, table, column.meta.id)) {
      try {
        if (user.column.meta.formula !== undefined) checkFormula(user.table, user.column, user.column.meta.formula, today, this.constants, this.tables);
        if (user.column.meta.summaryFormula !== undefined) checkSummaryFormula(user.table, user.column.meta.summaryFormula, today, this.constants, this.tables);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        apply(before);
        throw new EditError(msg.workbook.typeUsedInOtherTable(column.meta.name, user.table.name, user.column.meta.name, TYPE_LABELS[type], e.message));
      }
    }
    for (const user of table.columns) {
      if (user.meta.summaryFormula === undefined || !referencedNames(user.meta.summaryFormula).includes(column.meta.name)) continue;
      try {
        checkSummaryFormula(table, user.meta.summaryFormula, today, this.constants, this.tables);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        apply(before);
        throw new EditError(msg.workbook.typeUsedInSummary(column.meta.name, user.meta.name, TYPE_LABELS[type], e.message));
      }
    }
    return { undo: () => apply(before), redo: () => apply(after) };
  }

  /**
   * 数式を確かめる（列の設定で入力しているあいだに使う）。正しければ結果の型の名前と、置き換わる値の数を返す
   * （計算列でない列に数式を付けると、今の値は計算の結果で置き換わる）
   */
  previewFormula(tableId: string, columnId: string, formula: string): { ok: true; typeLabel: string; replaced: number } | { ok: false; message: string; at: number | null } {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    try {
      const compiled = checkFormula(table, column, closeParens(formula), todayDays(), this.constants, this.tables);
      let replaced = 0;
      if (column.meta.formula === undefined) {
        for (let r = 0; r < table.rowCount; r++) if (!column.data.isNull(table.slot(r))) replaced++;
      }
      return { ok: true, typeLabel: typeName(compiled.type), replaced };
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      return { ok: false, message: e.message, at: e.at };
    }
  }

  /**
   * 列に数式を付ける（計算列にする）・数式を直す。formula が null なら数式をやめる（今の値はそのまま残し、ふつうの列にする）。
   * 数式が正しくなければ EditError
   */
  setFormula(tableId: string, columnId: string, formula: string | null, workers?: WorkerGroup): void | Promise<void> {
    const table = this.editable(tableId);
    const { column } = this.column(table, columnId);
    const change = this.formulaChange(table, column, formula);
    if (!change) return;
    if (workers && workers.concurrency >= 2 && table.rowCount >= 300_000) {
      this.commandTables.set(change, [table]);
      this.history.push(change);
      return this.recalcParallel(workers).then(() => this.onChange?.());
    }
    this.commit(change, table);
  }

  /** 集計行の集計の式を確かめる（列の設定で入力しているあいだに使う）。正しければ結果の型の名前を返す */
  previewSummaryFormula(tableId: string, columnId: string, formula: string): { ok: true; typeLabel: string; replaced: number } | { ok: false; message: string; at: number | null } {
    const table = this.table(tableId);
    this.column(table, columnId);
    try {
      const compiled = checkSummaryFormula(table, closeParens(formula.trim().replace(/^[=＝]\s*/, "")), todayDays(), this.constants, this.tables);
      return { ok: true, typeLabel: typeName(compiled.type), replaced: 0 };
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      return { ok: false, message: e.message, at: e.at };
    }
  }

  /**
   * 集計行の集計を式で書く・式を直す。formula が null なら式をやめる（集計なしにする）。一覧から選んだ集計はやめる。
   * 集計は見た目だけの設定なので、読み取り専用のテーブルでも変えられる。式が正しくなければ EditError
   */
  setSummaryFormula(tableId: string, columnId: string, formula: string | null): void {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    const before = column.meta;
    const after: ColumnMeta = { ...before };
    delete after.summary;
    if (formula === null) {
      if (before.summaryFormula === undefined) return;
      delete after.summaryFormula;
    } else {
      const source = closeParens(formula.trim().replace(/^[=＝]\s*/, ""));
      if (source === "") throw new EditError(msg.workbook.enterSummaryFormula);
      try {
        checkSummaryFormula(table, source, todayDays(), this.constants, this.tables);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        throw new EditError(e.message);
      }
      if (source === before.summaryFormula && before.summary === undefined) return;
      after.summaryFormula = source;
    }
    column.meta = after;
    this.commit({
      label: formula === null ? msg.history.removeSummaryFormula : before.summaryFormula === undefined ? msg.history.setSummaryFormula : msg.history.changeSummaryFormula,
      undo: () => (column.meta = before),
      redo: () => (column.meta = after),
    });
  }

  // ---- 定数 ----

  private constantInfo(c: BookConstant): ConstantInfo {
    const raw = c.data.isNull(0) ? null : c.data.get(0);
    return {
      id: c.meta.id,
      name: c.meta.name,
      type: c.meta.type as ConstantType,
      currency: c.meta.format.currency,
      percent: !!c.meta.format.percent,
      value: raw === null ? "" : editText(c.meta, raw),
      display: raw === null ? "" : formatValue(c.meta, raw),
      memo: c.memo,
      usedBy: this.constantUsers(c.meta.name).map(({ table, column, key }) => (key === "summaryFormula" ? msg.workbook.usedBySummary : msg.workbook.usedByColumn)(table.name, column.meta.name)),
    };
  }

  /** 名前が name の定数を使っている列（すべてのテーブル。計算列の数式か集計行の式で使う列。key はどちらの式か） */
  private constantUsers(name: string): { table: Table; column: TableColumn; key: FormulaKey }[] {
    const out: { table: Table; column: TableColumn; key: FormulaKey }[] = [];
    for (const table of this.tables) {
      for (const column of table.columns) {
        for (const f of formulasOf(column.meta)) if (referencedConstants(f.source).includes(name)) out.push({ table, column, key: f.key });
      }
    }
    return out;
  }

  private constant(id: string): BookConstant {
    const c = this.constants.find((x) => x.meta.id === id);
    if (!c) throw new EditError(msg.workbook.constantNotFound);
    return c;
  }

  // ---- 履歴の時点（ディスカッション #107・#116） ----

  /** 時点のメモを確かめて、前後の空白を除いたメモを返す。空でもよい */
  checkSnapshotMemo(memo: string): string {
    const trimmed = memo.trim();
    if (trimmed.length > MAX_SNAPSHOT_MEMO) throw new EditError(msg.workbook.snapshotMemoTooLong(MAX_SNAPSHOT_MEMO));
    return trimmed;
  }

  private snapshot(number: number): FileSnapshot {
    const s = this.snapshots.find((x) => x.number === number);
    if (!s) throw new EditError(msg.workbook.snapshotNotFound);
    return s;
  }

  /** 時点が参照するデータの名前（重なりなし） */
  private snapshotBlobNames(snapshots: readonly FileSnapshot[] = this.snapshots): Set<string> {
    const names = new Set<string>();
    for (const s of snapshots) for (const t of s.tables) for (const c of t.columns) for (const h of Object.values(c.files ?? {})) names.add(h);
    return names;
  }

  /** 履歴が参照するデータの、圧縮した大きさの合計 */
  private snapshotBytes(): number {
    let bytes = 0;
    for (const name of this.snapshotBlobNames()) bytes += this.blobs.get(name)?.body.length ?? 0;
    return bytes;
  }

  /**
   * 今の状態を、メモを添えて履歴に残し、付けた番号を返す。book は今の状態を packBook で圧縮したもの（残すと決めた時点のデータで固める）。
   * 残したあとのファイルが ZIP の項目の数か大きさの上限を超えるなら、何も変えずに EditError（古い時点は消さない）
   */
  addSnapshot(memo: string, book: PackedBook, appVersion: string, createdAt: string = new Date().toISOString()): number {
    const trimmed = this.checkSnapshotMemo(memo);
    const number = Math.max(this.nextSnapshotNumber, ...this.snapshots.map((s) => s.number + 1));
    const snapshot: FileSnapshot = {
      number,
      ...(trimmed !== "" && { memo: trimmed }),
      createdAt,
      appVersion,
      tables: book.tables,
      ...(book.scripts && { scripts: book.scripts }),
      ...(book.constants.length > 0 && { constants: book.constants }),
    };
    // 保存したあとのファイル：今の状態は残した時点と同じ内容なので、時点のデータと manifest で見積もる
    const names = this.snapshotBlobNames([...this.snapshots, snapshot]);
    if (names.size + 1 > MAX_ZIP_ENTRIES) throw new EditError(msg.workbook.snapshotTooManyEntries);
    let bytes = 0;
    for (const n of names) bytes += (this.blobs.get(n) ?? book.blobs.get(n))!.body.length + ZIP_ENTRY_OVERHEAD;
    if (bytes > ZIP_MAX_BYTES) throw new EditError(msg.workbook.snapshotTooLarge);
    for (const [n, blob] of book.blobs) if (!this.blobs.has(n)) this.blobs.set(n, blob);
    // 番号の順に並べておく。元に戻して足し直しても、同じ場所に戻る
    const add = () => this.snapshots.splice(this.snapshots.filter((s) => s.number < number).length, 0, snapshot);
    const remove = () => (this.snapshots = this.snapshots.filter((s) => s !== snapshot));
    add();
    this.nextSnapshotNumber = number + 1;
    this.commitSnapshot({ label: msg.history.addSnapshot, undo: remove, redo: add });
    return number;
  }

  setSnapshotMemo(number: number, memo: string): void {
    const snapshot = this.snapshot(number);
    const next = this.checkSnapshotMemo(memo);
    const before = snapshot.memo ?? "";
    if (next === before) return;
    const set = (value: string) => {
      if (value === "") delete snapshot.memo;
      else snapshot.memo = value;
    };
    set(next);
    this.commitSnapshot({ label: msg.history.editSnapshotMemo, undo: () => set(before), redo: () => set(next) });
  }

  deleteSnapshot(number: number): void {
    const snapshot = this.snapshot(number);
    const at = this.snapshots.indexOf(snapshot);
    const remove = () => (this.snapshots = this.snapshots.filter((s) => s !== snapshot));
    const restore = () => this.snapshots.splice(at, 0, snapshot);
    remove();
    this.commitSnapshot({ label: msg.history.deleteSnapshot, undo: restore, redo: remove });
  }

  /** 時点を取り出すときに使う（内容はそのまま） */
  snapshotOf(number: number): FileSnapshot {
    return this.snapshot(number);
  }

  /** 履歴の操作を記録する。表の値は変えないので、計算し直さない */
  private commitSnapshot(command: Command): void {
    this.history.push(command);
    this.onChange?.();
  }

  /** 定数を足す（名前は重ならない「定数N」、型は数値、値は空）。足した定数の id を返す */
  addConstant(): string {
    this.checkConstantLimit(1);
    let n = 1;
    while (this.constants.some((c) => c.meta.name === defaultConstantName(n))) n++;
    let id = `k${this.nextConstantId++}`;
    while (this.constants.some((c) => c.meta.id === id)) id = `k${this.nextConstantId++}`;
    const constant = makeConstant(id, defaultConstantName(n), "number");
    constant.untouched = true;
    const add = () => this.constants.push(constant);
    const remove = () => (this.constants = this.constants.filter((c) => c !== constant));
    add();
    this.commit({ label: msg.history.addConstant, undo: remove, redo: add, neutral: this.isBlankConstant(constant) });
    return id;
  }

  /**
   * 定数の名前・型・通貨・値・メモを変える。名前を変えたら、すべてのテーブルの数式の中の名前も書き換える。
   * 型を変えて今の値が読めないときや、使っている数式が成り立たなくなるときは、何も変えずに EditError
   */
  updateConstant(id: string, changes: ConstantChanges): void {
    const constant = this.constant(id);
    const before = { meta: constant.meta, data: constant.data, memo: constant.memo, untouched: !!constant.untouched };
    const meta: ColumnMeta = { ...before.meta, format: { ...before.meta.format } };
    if (changes.name !== undefined) {
      const name = changes.name.trim();
      if (name === "") throw new EditError(msg.workbook.enterConstantName);
      if (/[\r\n]/.test(name)) throw new EditError(msg.workbook.constantNameNewline);
      if (this.constants.some((c) => c !== constant && c.meta.name === name)) throw new EditError(msg.workbook.duplicateConstant(name));
      meta.name = name;
    }
    if (changes.type !== undefined) {
      if (!CONSTANT_TYPES.includes(changes.type)) throw new EditError(msg.workbook.constantTypeNotAllowed);
      meta.type = changes.type;
    }
    if (changes.currency !== undefined) meta.format.currency = changes.currency;
    // % は見せ方だけ（値はそのまま）。数値の定数で使う
    if (changes.percent !== undefined) {
      if (changes.percent) meta.format.percent = true;
      else delete meta.format.percent;
    }
    let memo = before.memo;
    if (changes.memo !== undefined) {
      if (changes.memo.length > MAX_CONSTANT_MEMO) throw new EditError(msg.workbook.memoTooLong(MAX_CONSTANT_MEMO.toLocaleString("ja-JP")));
      memo = changes.memo;
    }
    // 値：入れた文字か、型を変えたなら今の値を新しい型で読み直す
    let data = before.data;
    const typeChanged = meta.type !== before.meta.type;
    if (changes.value !== undefined || typeChanged) {
      const text = changes.value ?? (before.data.isNull(0) ? "" : editText(before.meta, before.data.get(0)));
      data = createColumn(meta.type);
      data.ensureLength(1);
      if (text.trim() === "") data.set(0, null);
      else {
        const parsed = parseInput(meta, text, this.context());
        if (!parsed.ok) {
          throw new EditError(
            changes.value === undefined ? msg.workbook.constantValueMismatch(text, TYPE_LABELS[meta.type]) : parsed.message,
          );
        }
        data.set(0, parsed.value);
      }
    }
    if (before.untouched && meta.name === before.meta.name && !typeChanged && data.isNull(0)
      && meta.format.currency === before.meta.format.currency && !meta.format.percent && !memo) return;
    // 名前を変えたら、使っている数式の中の名前も書き換える（すべてのテーブル）
    const rewritten: { column: TableColumn; before: ColumnMeta; after: ColumnMeta }[] = [];
    if (meta.name !== before.meta.name) {
      const users = new Set(this.constantUsers(before.meta.name).map((u) => u.column));
      for (const column of users) {
        const next = rewriteFormulas(column.meta, (source) => renameConstantInFormula(source, before.meta.name, meta.name));
        if (next !== column.meta) rewritten.push({ column, before: column.meta, after: next });
      }
    }
    const after = { meta, data, memo, untouched: false };
    const apply = (state: typeof before, forward: boolean) => {
      constant.meta = state.meta;
      constant.data = state.data;
      constant.memo = state.memo;
      constant.untouched = state.untouched;
      for (const r of rewritten) r.column.meta = forward ? r.after : r.before;
    };
    apply(after, true);
    // 型・通貨を変えて、使っている数式が成り立たなくなるなら変えない
    if (typeChanged || meta.format.currency !== before.meta.format.currency) {
      const today = todayDays();
      for (const { table, column, key } of this.constantUsers(meta.name)) {
        try {
          if (key === "formula") checkFormula(table, column, column.meta.formula!, today, this.constants, this.tables);
          else checkSummaryFormula(table, column.meta.summaryFormula!, today, this.constants, this.tables);
        } catch (e) {
          if (!(e instanceof FormulaError)) throw e;
          apply(before, false);
          const where = key === "formula" ? msg.workbook.whereFormula : msg.workbook.whereSummary;
          throw new EditError(msg.workbook.constantTypeUsed(meta.name, table.name, column.meta.name, where, TYPE_LABELS[meta.type], e.message));
        }
      }
    }
    this.commit({ label: msg.history.changeConstant, undo: () => apply(before, false), redo: () => apply(after, true) });
  }

  /** 定数を消す。計算列で使っていれば消さずに EditError */
  deleteConstant(id: string): void {
    const constant = this.constant(id);
    const users = this.constantUsers(constant.meta.name);
    if (users.length > 0) {
      const names = users.slice(0, 3).map(({ table, column, key }) => (key === "summaryFormula" ? msg.workbook.usedBySummary : msg.workbook.usedByColumn)(table.name, column.meta.name)).join(msg.workbook.listSeparator);
      const what = users.every((u) => u.key === "formula") ? msg.workbook.constantUsersFormula : msg.workbook.constantUsersMixed;
      throw new EditError(
        msg.workbook.constantInUse(constant.meta.name, users.length, what, names, users.length > 3),
      );
    }
    const index = this.constants.indexOf(constant);
    const remove = () => (this.constants = this.constants.filter((c) => c !== constant));
    const add = () => this.constants.splice(index, 0, constant);
    remove();
    this.commit({ label: msg.history.deleteConstant, undo: add, redo: remove, neutral: constant.untouched === true });
  }

  /** 型がまだ決まっていない列か（作ったときの「自動」のままで、値がない） */
  private undecided(table: Table, column: TableColumn): boolean {
    return column.meta.autoType === true && table.isEmpty(column.data);
  }

  /** セルに「=」で始まる式を打った：型がまだ決まっていない空の列（existing が null なら右端に足す列）を計算列にする */
  private formulaFromCell(table: Table, existing: { column: TableColumn; index: number } | null, input: string): { col: number; typeNotice: string | null } {
    if (existing) {
      const change = this.formulaChange(table, existing.column, input);
      if (change) this.commit(change, table);
      return { col: existing.index, typeNotice: null };
    }
    const added = this.insertColumnsStep(table, table.columns.length, 1);
    try {
      const change = this.formulaChange(table, added.columns[0]!, input);
      const steps = change ? [added.step, change] : [added.step];
      this.commit({ label: msg.history.makeFormula, ...combine(steps) }, table);
    } catch (e) {
      added.step.undo();
      throw e;
    }
    return { col: table.columns.length - 1, typeNotice: null };
  }

  /** 列の数式を変える（ほかの手順と同じく、すぐ行って、元に戻す手順を返す）。変わらなければ null。数式が正しくなければ EditError（何も変えない） */
  private formulaChange(table: Table, column: TableColumn, formula: string | null): (Step & { label: string }) | null {
    const before = { meta: column.meta, data: column.data };
    if (formula !== null && column.meta.validation) throw new EditError(msg.validation.removeFirst);
    let after: { meta: ColumnMeta; data: Column };
    if (formula === null) {
      if (column.meta.formula === undefined) return null;
      const meta = { ...column.meta };
      delete meta.formula;
      after = { meta, data: column.data };
    } else {
      // 終わりの「)」が足りなければ足す
      const source = closeParens(formula.trim().replace(/^[=＝]\s*/, ""));
      let compiled;
      try {
        compiled = checkFormula(table, column, source, todayDays(), this.constants, this.tables);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        throw new EditError(e.message);
      }
      if (source === column.meta.formula) return null;
      const shape = columnShapeOf(compiled.type);
      const meta: ColumnMeta = {
        ...column.meta,
        type: shape.type,
        format: { ...column.meta.format, ...(shape.currency && { currency: shape.currency }) },
        options: [],
        formula: source,
        autoType: false,
      };
      // 値は計算し直すので、新しい列に入れる（元に戻すと、前の列の値に戻る）
      const data = column.meta.formula !== undefined && column.meta.type === shape.type ? column.data : createColumn(shape.type);
      after = { meta, data };
    }
    const apply = (state: { meta: ColumnMeta; data: Column }) => {
      column.meta = state.meta;
      if (column.data !== state.data) {
        column.data = state.data;
        state.data.ensureLength(table.slotCount);
      }
      if (state.meta.formula === undefined) column.errors = undefined;
    };
    apply(after);
    const label = formula === null ? msg.history.removeFormula : before.meta.formula === undefined ? msg.history.makeFormula : msg.history.changeFormula;
    return { label, undo: () => apply(before), redo: () => apply(after) };
  }

  /** 左から count 列を固定する（元に戻す記録には残さない） */
  setFrozen(tableId: string, count: number): void {
    const table = this.table(tableId);
    const next = Math.max(0, Math.min(Math.floor(count), table.columns.length));
    if (next === table.frozenColumns) return;
    table.frozenColumns = next;
    this.changedView();
  }

  /** 行・列の縞模様を切り替える（列の固定と同じく、元に戻す記録にも、内容の変更にもしない） */
  setStripes(tableId: string, stripes: { rows?: boolean; columns?: boolean }): void {
    const table = this.table(tableId);
    const before = [table.rowStripes, table.columnStripes];
    if (stripes.rows !== undefined) table.rowStripes = stripes.rows;
    if (stripes.columns !== undefined) table.columnStripes = stripes.columns;
    if (table.rowStripes !== before[0] || table.columnStripes !== before[1]) this.changedView();
  }

  // ---- マクロから使う操作 ----
  // 行は表示順の位置（0 から）で、絞り込みによらず、すべての行を数える。値の型の確かめは src/macro/values.ts で済ませてから呼ぶ

  /** 表示順の位置 position の行の、列の値（空値は null） */
  valueAt(table: Table, column: TableColumn, position: number): CellRaw | null {
    return column.data.value(table.slot(position));
  }

  /**
   * 列の値を、すべての行についてまとめて入れ替える（values は表示順の位置ごと。長さは行数と同じ）。
   * 変わったセルだけを記録する。入れ替えたセルの数を返す
   */
  setColumnValues(tableId: string, columnId: string, values: readonly (CellRaw | null)[], label = msg.history.macro): number {
    const table = this.editable(tableId);
    const { column } = this.column(table, columnId);
    if (column.meta.formula !== undefined) throw new EditError(formulaCellMessage(column.meta.name));
    if (values.length !== table.rowCount) throw new EditError(msg.macro.lengthMismatch(column.meta.name, values.length, table.rowCount));
    const changes = new CellChanges(table);
    for (let r = 0; r < values.length; r++) {
      const slot = table.slot(r);
      const next = values[r]!;
      if (column.data.value(slot) !== next) changes.record(column.data, slot, next);
    }
    if (changes.size === 0) return 0;
    // 値の入った列は、型を値から決め直さない（マクロが型を決めて書いたので）
    if (column.meta.autoType) {
      const before = column.meta;
      const after = { ...column.meta };
      delete after.autoType;
      column.meta = after;
      this.commit({ label, undo: () => { changes.undo(); column.meta = before; }, redo: () => { changes.redo(); column.meta = after; } }, table);
    } else {
      this.commit({ label, undo: () => changes.undo(), redo: () => changes.redo() }, table);
    }
    return changes.size;
  }

  /** 表の最後に空の行を count 行足す */
  appendRows(tableId: string, count: number, label = msg.history.macro): void {
    const table = this.editable(tableId);
    if (!Number.isInteger(count) || count < 0) throw new EditError(msg.workbook.badRowPosition);
    if (count === 0) return;
    this.commit({ label, ...this.insertRowsStep(table, table.rowCount, count) }, table);
  }

  /** 表示順の位置 positions の行を消す（重なりは1つにまとめ、昇順に並べてから消す） */
  deleteRowsAt(tableId: string, positions: readonly number[], label = msg.history.macro): number {
    const table = this.editable(tableId);
    for (const p of positions) {
      if (!Number.isInteger(p) || p < 0 || p >= table.rowCount) throw new EditError(msg.macro.rowOutside(p, table.rowCount));
    }
    const rows = [...new Set(positions)].sort((a, b) => a - b);
    if (rows.length === 0) return 0;
    this.commit({ label, ...this.removeRowsStep(table, rows) }, table);
    return rows.length;
  }

  /**
   * 列の名前と型を決めた、行のないテーブルを最後に足す。名前が重なれば止める（マクロはこの名前で表を探すので、勝手に変えない）。
   * 足したテーブルの id を返す
   */
  addTableWithColumns(name: string, specs: readonly { name: string; type: ColumnType; currency?: CurrencyCode; choices?: readonly string[] }[], label = msg.history.macro): string {
    this.checkTableLimit();
    const tableName = name.trim();
    if (tableName === "") throw new EditError(msg.workbook.enterTableName);
    if (this.tables.some((t) => t.name === tableName)) throw new EditError(msg.workbook.duplicateTableName(tableName));
    if (specs.length === 0) throw new EditError(msg.macro.noColumns(tableName));
    if (specs.length > MAX_COLUMNS) throw new EditError(msg.workbook.tooManyColumns(MAX_COLUMNS.toLocaleString("ja-JP")));
    const table = new Table(this.newTableId(), tableName);
    const names = new Set<string>();
    for (const spec of specs) {
      const columnName = spec.name.trim();
      if (columnName === "") throw new EditError(msg.macro.emptyColumnName(tableName));
      if (names.has(columnName)) throw new EditError(msg.macro.duplicateColumnName(tableName, columnName));
      names.add(columnName);
      if (!COLUMN_TYPES.includes(spec.type)) throw new EditError(msg.macro.unknownType(columnName, String(spec.type)));
      const labels = spec.type === "choice" ? [...new Set(spec.choices ?? [])] : [];
      if (labels.length > MAX_CHOICES) throw new EditError(msg.workbook.tooManyChoices(MAX_CHOICES.toLocaleString("ja-JP")));
      if (spec.currency !== undefined && !(spec.currency in CURRENCIES)) throw new EditError(msg.macro.unknownCurrency(columnName, String(spec.currency)));
      const meta: ColumnMeta = {
        id: table.newColumnId(),
        name: columnName,
        type: spec.type,
        format: { ...DEFAULT_FORMAT, ...(spec.currency && { currency: spec.currency }) },
        options: labels.map((l, i) => ({ id: i + 1, label: l, color: CHOICE_COLOR_ORDER[i % CHOICE_COLOR_ORDER.length]! })),
        width: Math.max(defaultWidth(spec.type), headerFitWidth(columnName, MIN_COLUMN_WIDTH)),
      };
      table.columns.push({ meta, data: createColumn(spec.type) });
    }
    table.resetOrder(0);
    const add = () => this.tables.push(table);
    const remove = () => {
      this.tables = this.tables.filter((t) => t !== table);
    };
    add();
    this.commit({ label, undo: remove, redo: add });
    return table.id;
  }

  // ---- 元に戻す／やり直し ----

  undo(): string | null {
    this.checkHistory(this.history.nextUndo, "undo");
    const command = this.history.undo();
    if (command) this.changed(command);
    return command?.label ?? null;
  }

  redo(): string | null {
    this.checkHistory(this.history.nextRedo, "redo");
    const command = this.history.redo();
    if (command) this.changed(command);
    return command?.label ?? null;
  }

  /** 次に元に戻す（やり直す）操作が、読み取り専用のテーブルを変えるものなら止める */
  private checkHistory(command: Command | null, what: "undo" | "redo"): void {
    const table = command && this.commandTables.get(command)?.find((t) => t.readOnly && this.tables.includes(t));
    if (table) {
      throw new EditError((what === "undo" ? msg.engineCommon.readOnlyCommand : msg.engineCommon.readOnlyCommandRedo)(table.name, command!.label, readOnlyUnlock()));
    }
  }
}

