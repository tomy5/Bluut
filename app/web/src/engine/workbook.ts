import { EditError, combine, restoreMeta, type Step } from "./operations/steps";
import { CellChanges, Skipped, decideTypeStep, typeNotice, withNewChoice } from "./operations/cells";
import { previewSplit, splitColumnStep } from "./operations/splitColumn";
import { insertColumnsStep, insertRowsStep, range, removeColumnsStep, removeRowsStep } from "./operations/structure";
import { copyTableData, tablesWithoutBlanks, type Blanks } from "./operations/tables";
import { constantInfo, constantUsers, updateConstantStep } from "./operations/constants";
import { checkSnapshotSize, snapshotBytes, snapshotInfo } from "./operations/snapshots";
import type { WorkerGroup } from "./parallel";
import { sortOrderParallel } from "./query/sort";
import type { BookScripts, DuplicatePreview } from "../shared/protocol";
import type { CustomFunctions } from "./formula/custom";
// ワークブック：テーブルの集まりと、編集の操作。
// 操作はすべてここを通り、元に戻す記録（History）と、保存が必要な印（変更のあったチャンク・メタ情報）を残す。

import { formulaCellMessage, formulaInCellMessage, FORMULA_START } from "../shared/formula/formulaMessages";
import type { CellRange, ColumnChanges, ColumnWidth, ConstantChanges, NowText, PasteResult, SavedFilter, SummaryResult, TableInfo, TypeChangePreview, WorkbookInfo } from "../shared/protocol";
import type { FileSnapshot, PackedBook } from "./io/bluut/codec";
import type { PackedBlob } from "./io/zip";
import { MAX_SNAPSHOT_MEMO, nowFor, nowTimeFor } from "../shared/protocol";
import {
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
  type ColumnMeta,
  type ColumnType,
  type CurrencyCode,
  type SummaryKind,
} from "../shared/schema";
import { copyRange, pasteRange } from "./operations/clipboard";
import { allSummaries, selectionSummary, type SummaryContext } from "./query/summary";
import { bindSavedChoices, isSavedFilters, updateChoiceFilters } from "./query/filterPresets";
import type { GroupSpec } from "../shared/group";
import { groupRowCount, groupTable } from "./query/group";
import { History, type Command } from "./history";
import { swapBytes, createColumn, type Column } from "./store/column";
import { makeConstant, type BookConstant } from "./store/constant";
import { Table, type SortKey, type TableColumn } from "./store/table";
import { sortLabel } from "../shared/sortKeys";
import { convertColumn } from "./types/convert";
import { countStale } from "./query/filter";
import { inferType, makeOptions } from "./types/infer";
import { FormulaError, columnShapeOf, todayDays, typeName } from "./formula/compile";
import { closeParens, referencedNames, renameColumnInFormula, renameColumnsInFormula, renameTableInFormula, rewriteFormulas } from "./formula/parse";
import { checkFormula, checkSummaryFormula, columnsUsedByFormulas, dependentsOf, foreignUsersOf, recalcBook, recalcBookParallel, tableUsersOf } from "./formula/recalc";
import { editText, parseInput, type CellRaw, type ParseContext } from "./types/values";
import { ruleError } from "./validation";
import { makeSeries, SeriesError } from "./types/series";
import { readOnlyUnlock, readOnlyMessage } from "../shared/readOnly";
import { decodeWebAddress } from "../shared/links";
import { duplicatePositions, scanPositions, type DuplicateArgs } from "./query/duplicates";
import { widestTexts } from "./query/widest";
import { copiedTableName, defaultConstantName, defaultTableName, isDefaultTableName, msg } from "../shared/i18n";

/** マクロの作業用コピーの初期スロット番号は、実行直前の表示順（絞り込み前の行番号）に対応する。 */
function transferMacroFilter(previous: Table, next: Table, from: Table, to: Table): void {
  if (!from.filtered) {
    to.setFilter([], null);
    return;
  }
  // 並べ替え・削除でも同じ行の表示を維持する。復活した行や新しい行は通常の行追加と同じく見せる。
  const unmatched = 2;
  const shown = new Uint8Array(to.slotCount).fill(unmatched);
  to.setFilter(from.filters, shown, from.groups);
  to.filterOutdated = from.filterOutdated;
  const ids = new Set([...from.filters, ...from.groups.flat()].map(f => f.columnId));
  const checked = from.columns.flatMap((c, i) => ids.has(c.meta.id) ? [{ from: c.data, to: to.columns[i]!.data }] : []);
  for (let row = 0; row < next.rowCount; row++) {
    const slot = next.slot(row);
    if (slot >= previous.rowCount) continue;
    const original = previous.slot(slot);
    const a = from === previous ? original : slot;
    const b = to === previous ? original : slot;
    shown[b] = Number(from.isShown(a));
    if (shown[b] && (from.touched.has(a) || checked.some(c => c.from.value(a) !== c.to.value(b)))) to.touch(b);
  }
  for (let row = 0; row < to.rowCount; row++) {
    const slot = to.slot(row);
    if (shown[slot] === unmatched) {
      shown[slot] = 1;
      to.touch(slot);
    }
  }
}

/** 列の幅を、決まった範囲の整数に収める */
function clampWidth(width: number): number {
  return Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, width)));
}

export { EditError, formulaCellMessage, formulaInCellMessage };
export type { Blanks };

type PasteSummary = Omit<PasteResult, "workbook">;

/**
 * 内容が同じかを見分ける印。mark は内容を変えた操作の番号（History.contentMark）、
 * rowsMark は空行の増減も含む操作の番号。設定を切り替えても保存時と比較できるよう両方を記録する。
 * readOnly は読み取り専用のテーブル（切り替えは元に戻すに入らないが、保存していない変更には数える）、
 * view は見た目の設定（列幅・グループ化・列の固定・縞）を変えた回数
 */
export type ContentStamp = { readonly mark: number; readonly rowsMark: number; readonly readOnly: string; readonly view: number };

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
    const bytes = (s?: BookScripts) => s ? 2 * (s.functions.length + s.macros.reduce((n, m) => n + m.source.length, 0)) : 0;
    this.commit({ label: msg.bookScripts.edit, bytes: Math.max(bytes(before), bytes(scripts)), undo, redo });
  }

  /** マクロの作業用ブックだけで、書き込んだ表を記録する。 */
  private macroEdits?: Set<Table>;

  /** 実行前の表には触れず、全操作に成功した場合にだけ作業用の表へ切り替える。 */
  macroCopy(): Workbook {
    const copy = new Workbook(this.context);
    copy.macroEdits = new Set();
    copy.autoColors = this.autoColors;
    copy.keepBlankRows = this.keepBlankRows;
    copy.tables = this.tables.map((source) => {
      const table = copyTableData(source, source.id, source.name);
      table.readOnly = source.readOnly;
      table.group = source.group;
      table.groupStale = source.groupStale;
      table.groupFiltered = source.groupFiltered;
      table.markSorted(source.sorted());
      if (source.filtered) {
        const shown = Uint8Array.from({ length: source.rowCount }, (_, i) => Number(source.isShown(source.slot(i))));
        table.setFilter(structuredClone(source.filters), shown, structuredClone(source.groups));
        for (let i = 0; i < source.rowCount; i++) if (source.touched.has(source.slot(i))) table.touch(i);
        table.filterOutdated = source.filterOutdated;
      }
      return table;
    });
    copy.nextTableId = this.nextTableId;
    copy.constants = this.constants;
    copy.installScripts(this.scripts, this.functions);
    copy.recalc();
    copy.checkGroups();
    return copy;
  }

  applyMacro(copy: Workbook): void {
    const edited = copy.macroEdits;
    if (!edited?.size) return;
    // 以前の操作は元の Table を参照する。変更した表だけを入れ替え、
    // やり直し時もコードの再実行や作業用ブックの履歴は必要ない。
    const before = new Map(this.tables.map(t => [t.id, t]));
    const pairs = [...edited].flatMap(next => {
      const previous = before.get(next.id);
      return previous ? [{ previous, next, filter: previous.filterRevision }] : [];
    });
    let stored = copy.tables.map(t => edited.has(t) ? t : before.get(t.id)!);
    const swap = () => {
      // 列の構成はマクロで変えられない。履歴外の表示設定は現在の表から引き継ぐ。
      for (const pair of pairs) {
        const { previous, next } = pair;
        const [from, to] = this.tables.includes(previous) ? [previous, next] : [next, previous];
        // 実行後に絞り込み直したときだけ、条件と表示行を反対側の表にも移す。
        if (pair.filter !== from.filterRevision) transferMacroFilter(previous, next, from, to);
        pair.filter = to.filterRevision;
        to.frozenColumns = from.frozenColumns;
        to.rowStripes = from.rowStripes;
        to.columnStripes = from.columnStripes;
        from.columns.forEach(({ meta }, i) => {
          const dest = to.columns[i]!;
          restoreMeta(dest, dest.meta, undefined, meta);
        });
      }
      [this.tables, stored] = [stored, this.tables];
    };
    this.nextTableId = copy.nextTableId;
    swap();
    const previous = pairs.map(p => p.previous);
    const next = [...edited];
    const bytes = (tables: Table[]) => tables.reduce((n, t) => n + t.estimatedBytes, 0);
    this.commit({ label: msg.history.macro, bytes: Math.max(bytes(previous), bytes(next)), undo: swap, redo: swap }, [...next, ...previous]);
  }
  /** 履歴の時点（古い順） */
  snapshots: FileSnapshot[] = [];
  /** 次に残す時点の番号。時点を消しても、元に戻しても下げない（番号を使い回さない） */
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
  private saved: ContentStamp = { mark: 0, rowsMark: 0, readOnly: "", view: 0 };
  /** 見た目の設定を変えた回数。元の設定に戻しても減らさない（数え直すと、テーブルや列を足し消しするたびに比べ直すことになるため） */
  private viewMark = 0;

  /** 端末ごとの設定。ブックの保存内容や編集履歴には含めない。 */
  keepBlankRows = false;
  autoColors = true;
  private readonly choiceContext = (): ParseContext => ({ ...this.context(), autoColors: this.autoColors });

  constructor(private readonly context: () => ParseContext) {}

  /** 絞り込んだあとに直した・足した行のうち、条件に合わない行の数え方 */
  private readonly staleCounter = (table: Table) => countStale(table, this.context());

  get hasScripts(): boolean {
    return !!this.scripts || this.snapshots.some((s) => s.scripts);
  }

  info(): WorkbookInfo {
    this.checkGroups();
    return {
      tables: this.tables.map((t) => t.info(this.staleCounter, this.summaryContext())),
      constants: this.constants.map((c) => constantInfo(this.tables, c)),
      ...(this.scripts && { scripts: this.scripts }),
      ...(this.functions?.size && { functionSignatures: Array.from(this.functions.values(), ({ info }) => {
        const { name, usage, description, params, result } = info;
        return { name, usage, description, params, result };
      }) }),
      ...(this.hasScripts && { hasScripts: true }),
      snapshots: this.snapshots.map(snapshotInfo),
      snapshotBytes: snapshotBytes(this.snapshots, this.blobs),
      ...(this.history.capacityDrop && { capacityDrop: this.history.capacityDrop }),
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
    return { mark: this.history.contentMark(), rowsMark: this.history.contentMark(true), readOnly: this.readOnlyKey(), view: this.viewMark };
  }

  /** stamp を取ったときの内容を「保存したとき」とする（省けば現在の内容） */
  markSaved(stamp: ContentStamp = this.contentStamp()): void {
    this.saved = stamp;
  }

  /**
   * 保存したときから内容が変わったか。保存対象外の空行・空列・空テーブル・空の定数の増減は数えない。
   * 元に戻すで保存したときの状態まで戻れば、変わっていないことになる
   */
  contentChanged(): boolean {
    const now = this.contentStamp();
    return now.mark !== this.saved.mark || now.readOnly !== this.saved.readOnly ||
      (this.keepBlankRows && now.rowsMark !== this.saved.rowsMark);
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
    return table.savedFilters.length === 0 && isDefaultTableName(table.name) && table.columns.every((c) => this.isBlankColumn(table, c));
  }

  /** 表示順の position 行目のすべてのセルが空か */
  private isBlankRow(table: Table, position: number): boolean {
    return table.isBlankRow(position);
  }

  /** 数式が参照する定数は、未入力でもファイルに残す。 */
  private isBlankConstant(c: BookConstant): boolean {
    return c.untouched === true && constantUsers(this.tables, c.meta.name).length === 0;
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
    // 保存した絞り込みや集計条件が参照する空列も残す。
    for (const table of this.tables) {
      if (!table.savedFilters.length) continue;
      const ids = new Set<string>();
      for (const { filters, groups } of table.savedFilters) {
        for (const conditions of [filters, ...groups]) for (const f of conditions) ids.add(f.columnId);
      }
      for (const column of table.columns) if (ids.has(column.meta.id)) out.add(column);
    }
    for (const { group } of this.tables) {
      if (!group) continue;
      const source = this.tables.find(t => t.id === group.sourceId);
      const ids = new Set([...group.keys, ...group.metrics.map(m => m.columnId)]);
      for (const column of source?.columns ?? []) if (ids.has(column.meta.id)) out.add(column);
    }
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
      if (table.group) continue;
      if (this.isBlankTable(table) && !table.columns.some((c) => kept.has(c))) {
        tables.push(table);
        continue;
      }
      const rows = this.keepBlankRows ? [] : table.blankRows();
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
    return tablesWithoutBlanks(this.tables, blanks);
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
        steps.push(removeRowsStep(table, rows));
        rowCount += rows.length;
      }
      if (columns.length) {
        const remove = new Set(columns.filter((column) => !kept?.has(column)));
        const targets = table.columns.flatMap((column, index) => remove.has(column) ? [{ column, index }] : []);
        if (targets.length) {
          steps.push(removeColumnsStep(table, targets));
          columnCount += targets.length;
        }
      }
      if (steps.length > before) tables.push(table);
    }
    if (!steps.length) return false;
    const labels = [];
    if (rowCount) labels.push(msg.history.deleteRows(rowCount, rowCount.toLocaleString("ja-JP")));
    if (columnCount) labels.push(msg.history.deleteColumns(columnCount, columnCount.toLocaleString("ja-JP")));
    this.commit({ ...combine(steps), label: labels.join(" / "), neutral: true, changesRows: rowCount > 0 }, tables);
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
    if (table) {
      const affected = table instanceof Table ? [table] : table;
      this.commandTables.set(command, affected);
      if (this.macroEdits) for (const t of affected) this.macroEdits.add(t);
    }
    // 作業用ブック内では個々の操作を取り消せないため、大規模な差分を保持しない。
    if (!this.macroEdits) this.history.push(command);
    this.recalc(command);
    this.checkGroups(command);
    if (neutralAfterRecalc) command.neutral = neutralAfterRecalc();
    this.onChange?.();
  }

  /** 内容を変えるテーブル。読み取り専用なら、理由と解除の仕方を出して止める */
  private editable(tableId: string): Table {
    const table = this.table(tableId);
    if (table.group) throw new EditError(msg.group.locked);
    if (table.readOnly) throw new EditError(readOnlyMessage(table.name));
    return table;
  }

  /** テーブルを読み取り専用にする・解除する（元に戻す記録には残さないが、保存していない変更にする） */
  setReadOnly(tableId: string, on: boolean): void {
    const table = this.table(tableId);
    if (table.group && !on) throw new EditError(msg.group.locked);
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

  checkTableLimit(count = 1): void {
    if (this.tables.length + count > MAX_TABLES) throw new EditError(msg.workbook.tableLimit(MAX_TABLES));
  }

  private checkConstantLimit(adding: number): void {
    if (adding > 0 && this.constants.length + adding > MAX_CONSTANTS) {
      throw new EditError(msg.workbook.constantLimit(MAX_CONSTANTS));
    }
  }

  /** テーブルを足す（元に戻すと消える）。after を渡せば、そのテーブルのすぐ下に置く（なければ最後） */
  addTable(table: Table, label = msg.history.addTable, after: Table | null = null): void {
    this.addTables([table], after, label);
  }

  /** 取り込み元での並びを保ち、まとめて1回で取り消せるようにする。 */
  addTables(tables: Table[], after: Table | null, label = msg.history.addTable): void {
    this.checkTableLimit(tables.length);
    const add = () => {
      const index = after ? this.tables.indexOf(after) : -1;
      this.tables.splice(index >= 0 ? index + 1 : this.tables.length, 0, ...tables);
    };
    const remove = () => {
      this.tables = this.tables.filter((t) => !tables.includes(t));
    };
    const names = new Set(this.tables.map((t) => t.name));
    for (const table of tables) {
      table.name = this.uniqueTableName(table.name, names);
      names.add(table.name);
    }
    add();
    this.commit({ label, bytes: tables.reduce((n, t) => n + t.estimatedBytes, 0), undo: remove, redo: add, neutral: tables.every((t) => this.tableNeverInFile(t)) });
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
    table.savedFilters = structuredClone(source.savedFilters);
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
      this.commit({ label: msg.history.pasteTable, bytes: table.estimatedBytes, undo: remove, redo: add });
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
    insertColumnsStep(table, 0, 1);
    insertRowsStep(table, 0, 1);
    if (record) {
      this.addTable(table, msg.history.createTable);
    } else {
      this.tables.push(table);
      this.changed();
    }
    return table.id;
  }

  // 元表の版と集計範囲で判定し、表示のたびに全行を再集計しない。
  private readonly groupInputs = new WeakMap<Table, { filter: number | undefined; values: unknown[] }>();
  private readonly groupChanges = new WeakMap<Command, Map<Table, number | undefined>>();

  private checkGroups(command?: Command, replay?: "undo" | "redo"): void {
    for (const result of this.tables) {
      const spec = result.group;
      if (!spec) continue;
      const source = this.tables.find(t => t.id === spec.sourceId);
      const current: unknown[] = [source?.orderVersion, source?.rowCount];
      if (source) {
        const ids = new Set([...spec.keys, ...spec.metrics.map(m => m.columnId)]);
        const checks: Uint32Array[] = [];
        for (const c of source.columns) {
          if (!ids.has(c.meta.id)) continue;
          current.push(c.meta.id, c.meta.name, c.meta.type, c.meta.options, c.data, c.data.version, c.errors?.count);
          if (c.errors) checks.push(c.errors.at);
        }
        // 対象外の列だけを編集しても、末尾の空行が増減すると集計する範囲が変わる。
        current.push(groupRowCount(source, checks));
      }
      const before = this.groupInputs.get(result);
      const filter = source?.filterRevision;
      this.groupInputs.set(result, { filter, values: current });
      // 元に戻す操作でも列の版番号は増える。履歴をたどるときは、元の操作で変わった印だけ戻す。
      // 絞り込みは履歴に含まれないため、その間に変わった場合は要更新のままにする。
      if (command && replay) {
        const changed = this.groupChanges.get(command);
        if (changed?.has(result)) result.groupStale = replay === "redo" || changed.get(result) !== source?.filterRevision;
        else if (before && before.filter !== filter && (result.groupFiltered || source?.filtered)) result.groupStale = true;
        continue;
      }
      const different = before && (before.filter !== filter || before.values.length !== current.length || before.values.some((v, i) => v !== current[i]));
      if (!result.groupStale && (!source || different)) {
        result.groupStale = true;
        if (command) {
          const changed = this.groupChanges.get(command) ?? new Map<Table, number | undefined>();
          changed.set(result, before?.filter);
          this.groupChanges.set(command, changed);
        }
      }
    }
  }

  buildGroup(spec: GroupSpec, targetId?: string, preview = false) {
    const source = this.tables.find(t => t.id === spec.sourceId);
    if (!source || source.group) throw new EditError(msg.group.missing);
    const previous = targetId ? this.table(targetId) : undefined;
    if (previous && previous.group?.sourceId !== source.id) throw new EditError(msg.group.invalid);
    const name = previous?.name ?? source.name + "_" + msg.group.suffix;
    const { table, errors, count } = groupTable(source, spec, previous?.id ?? (preview ? "" : this.newTableId()), name, preview ? 5 : Infinity);
    table.group = spec;
    table.groupFiltered = source.filtered;
    return { source, previous, table, errors, count };
  }

  applyGroup(spec: GroupSpec, targetId?: string) {
    if (!targetId) this.checkTableLimit();
    const { source, previous, table, errors } = this.buildGroup(spec, targetId);
    if (!previous) {
      this.addTable(table, msg.group.create, source);
      return { tableId: table.id, errors };
    }
    // 他表の式で参照中の列を消したり、異なる型に置き換えたりしない。
    const byName = new Map(table.columns.map(c => [c.meta.name, c]));
    for (const old of previous.columns) {
      const next = byName.get(old.meta.name);
      if (next && next.meta.type === old.meta.type) {
        next.meta.width = old.meta.width;
        continue;
      }
      const users = foreignUsersOf(this.tables, previous, old.meta.id);
      if (users.length) {
        const names = users.slice(0, 3).map(u => msg.workbook.usedByColumn(u.table.name, u.column.meta.name)).join(msg.workbook.listSeparator);
        throw new EditError(msg.workbook.columnUsedByOtherTables(old.meta.name, users.length, names, users.length > 3));
      }
    }
    // 集計条件を変えたとき、削除した列の絞り込みを別の列に適用しない。
    table.savedFilters = previous.savedFilters;
    table.nextColumnId = previous.nextColumnId;
    const oldByName = new Map(previous.columns.map(c => [c.meta.name, c.meta]));
    for (const column of table.columns) {
      const old = oldByName.get(column.meta.name);
      column.meta.id = old && old.type === column.meta.type ? old.id : table.newColumnId();
    }
    table.rowStripes = previous.rowStripes;
    table.columnStripes = previous.columnStripes;
    table.frozenColumns = Math.min(previous.frozenColumns, table.columns.length);
    const index = this.tables.indexOf(previous);
    const redo = () => { this.tables[index] = table; };
    redo();
    const label = JSON.stringify(spec) === JSON.stringify(previous.group) ? msg.group.refresh : msg.group.edit;
    this.commit({ label, bytes: Math.max(previous.estimatedBytes, table.estimatedBytes), undo: () => { this.tables[index] = previous; }, redo });
    return { tableId: table.id, errors };
  }

  detachGroup(id: string): void {
    const table = this.table(id);
    const spec = table.group;
    if (!spec) throw new EditError(msg.group.invalid);
    const redo = () => { table.group = undefined; table.readOnly = false; };
    redo();
    this.commit({ label: msg.group.detach, undo: () => { table.group = spec; table.readOnly = true; }, redo });
  }

  setSavedFilters(tableId: string, savedFilters: SavedFilter[]): void {
    if (!isSavedFilters(savedFilters)) throw new EditError(msg.filter.invalidPreset);
    const table = this.table(tableId);
    const before = table.savedFilters;
    const after = bindSavedChoices(structuredClone(savedFilters), table.columns.map(c => c.meta));
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    const undo = () => { table.savedFilters = before; };
    const redo = () => { table.savedFilters = after; };
    redo();
    this.commit({ label: msg.filter.editPresets, undo, redo });
  }

  duplicateTable(tableId: string): string {
    this.checkTableLimit();
    const source = this.table(tableId);
    const copy = copyTableData(source, this.newTableId(), this.uniqueTableName(copiedTableName(source.name)));
    const add = () => {
      this.tables.splice(this.tables.indexOf(source) + 1, 0, copy);
    };
    const remove = () => {
      this.tables = this.tables.filter((t) => t !== copy);
    };
    add();
    this.commit({ label: msg.history.copyTable, bytes: copy.estimatedBytes, undo: remove, redo: add, neutral: this.tableNeverInFile(copy) });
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
      for (const r of rewritten) restoreMeta(r.column, forward ? r.after : r.before);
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
      ...combine(steps),
    });
  }

  private removeTableStep(table: Table): Step {
    const index = this.tables.indexOf(table);
    const remove = () => {
      this.tables.splice(this.tables.indexOf(table), 1);
    };
    remove();
    return {
      bytes: table.estimatedBytes,
      undo: () => {
        this.tables.splice(index, 0, table);
      },
      redo: remove,
    };
  }

  /** 複数追加時は同じ取り込みで先に付けた名前も候補から外す。 */
  private uniqueTableName(base: string, names?: Set<string>): string {
    const taken = (name: string) => names ? names.has(name) : this.tables.some((t) => t.name === name);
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
      if (row === shownRows) steps.push(insertRowsStep(table, table.rowCount, 1));
      let column: TableColumn;
      let col: number;
      if (existing) {
        ({ column, index: col } = existing);
      } else {
        const added = insertColumnsStep(table, table.columns.length, 1);
        steps.push(added.step);
        column = added.columns[0]!;
        col = table.columns.length - 1;
      }
      const decided = this.undecided(table, column) ? decideTypeStep(table, column, [input], this.context) : null;
      if (decided?.step) steps.push(decided.step);
      let parsed = parseInput(column.meta, input, this.context());
      if (!parsed.ok && parsed.notInChoices && addChoice) {
        const metaBefore = column.meta;
        const metaAfter = withNewChoice(column.meta, input.trim(), this.autoColors);
        column.meta = metaAfter;
        steps.push({ undo: () => restoreMeta(column, metaBefore), redo: () => restoreMeta(column, metaAfter) });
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
        command.cellEdit = { slot, columnId: column.meta.id, blankChanged: changes.firstWasBlank !== (parsed.value === null) };
      }
      this.commit(command, table);
      return { col, typeNotice: typeNotice(decided ? [decided.decided] : []) };
    } catch (e) {
      combine(steps).undo();
      throw e;
    }
  }

  /**
   * 貼り付け。表の下や右にはみ出した分は行や列を足す。型に合わない値は入力せず数える。
   * 型がまだ決まっていない列は、貼り付ける値から型を決める
   */
  pasteCells(tableId: string, row: number, col: number, values: string[][], label: string = msg.history.paste, confirmed = false, inferChoices = false): PasteSummary {
    const table = this.editable(tableId);
    const { step, summary } = pasteRange(table, row, col, values, confirmed, this.choiceContext, inferChoices);
    if (step) this.commit({ label, ...step }, table);
    return summary;
  }

  /**
   * 置換で作った文字を、その列の型の値として読み込んで書く（1回の「元に戻す」にまとめる）。
   * 型に合わない文字と、選択肢にない文字は書かずに数える（選択肢は勝手に増やさない）。置き換えて空になったセルは空にする
   */
  applyReplacements(
    tableId: string,
    edits: readonly { col: number; row: number; text: string }[],
    label: string,
    preview?: (row: number, col: number, before: string, after: string) => void,
  ): { applied: number; rejected: number; firstError: string | null; tooLong: number; firstTooLong: string | null } {
    const table = this.editable(tableId);
    const ctx = this.context();
    const changes = new CellChanges(table);
    const skipped = new Skipped();
    let applied = 0;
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
      const slot = table.viewSlot(row);
      const before = column.data.value(slot);
      // 「1」を「01」にするなど、型変換で同じ値になれば件数にも履歴にも含めない。
      if (before === parsed.value) continue;
      applied++;
      if (!preview) changes.record(column.data, slot, parsed.value);
      else if (applied <= 3) {
        preview(table.viewPosition(row), col, before === null ? "" : editText(column.meta, before),
          parsed.value === null ? "" : editText(column.meta, parsed.value));
      }
    }
    if (changes.size > 0) this.commit({ label, ...combine([changes]) }, table);
    return { applied, ...skipped.summary() };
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
    this.commit({ label: msg.history.clearCells, ...combine([changes]) }, table);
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
    if (changes.size > 0) this.commit({ label: msg.filter.kinds.edgeSpace, ...combine([changes]) }, table);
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

  /** メニューを開くときだけ、入力規則の検査と同じ変換候補を最初の1件まで探す。 */
  canDecodeUrls(tableId: string, range: CellRange): boolean {
    const table = this.table(tableId);
    if (table.readOnly) return false;
    const r = this.clampRange(table, range);
    for (let col = r.colStart; col < r.colEnd; col++) {
      const meta = table.columns[col]!.meta;
      if (meta.type !== "text" || meta.formula !== undefined) continue;
      if (!this.generatedInputs(tableId, r, col, "decodeUrls").next().done) return true;
    }
    return false;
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
    if (changes.size > 0) this.commit({ label: msg.history.decode, ...combine([changes]) }, table);
    return { decoded: changes.size, failed, firstFailed };
  }

  /** 選択内で値の直後に続く空欄を、表示順でひとまとまりずつ返す。 */
  private *blankRuns(table: Table, r: CellRange, { data }: TableColumn) {
    let source = -1;
    for (let row = r.rowStart; row < r.rowEnd; row++) {
      const slot = table.viewSlot(row);
      if (!data.isNull(slot)) {
        source = slot;
      } else if (source !== -1) {
        const start = row;
        while (row + 1 < r.rowEnd && data.isNull(table.viewSlot(row + 1))) row++;
        yield { start, end: row + 1, source };
      }
    }
  }

  /** 連続した空欄には同じ値を入れるので、入力規則はひとまとまりにつき1回調べる。 */
  *blankFillInputs(tableId: string, range: CellRange, col: number): Generator<string> {
    const table = this.editable(tableId);
    const column = table.columns[col]!;
    const { meta } = column;
    for (const { source } of this.blankRuns(table, this.clampRange(table, range), column)) {
      yield editText(meta, column.data.get(source));
    }
  }

  fillBlanks(tableId: string, cellRange: CellRange): number {
    const table = this.editable(tableId);
    const r = this.clampRange(table, cellRange);
    if (r.rowEnd <= r.rowStart || r.colEnd <= r.colStart) return 0;
    const columns = table.columns.slice(r.colStart, r.colEnd);
    const formula = columns.find((c) => c.meta.formula !== undefined);
    if (formula) throw new EditError(formulaCellMessage(formula.meta.name));
    // 補完前は必ず空欄なので、値の前後を保持せず、変える位置だけを列ごとに1ビットで記録する。
    const length = r.rowEnd - r.rowStart;
    const targets = new Map<TableColumn, Uint8Array>();
    let filled = 0;
    for (const column of columns) {
      let bits: Uint8Array | undefined;
      for (const { start, end } of this.blankRuns(table, r, column)) {
        bits ??= new Uint8Array(Math.ceil(length / 8));
        for (let i = start - r.rowStart; i < end - r.rowStart; i++) bits[i >>> 3]! |= 1 << (i & 7);
        filled += end - start;
      }
      if (bits) targets.set(column, bits);
    }
    if (!filled) return 0;

    // 絞り込みを変えても元の順でやり直せるよう、実行時の表示順を全列で共有する。
    const slots = new Uint32Array(length);
    for (let i = 0; i < length; i++) slots[i] = table.viewSlot(r.rowStart + i);
    const apply = (undo: boolean) => {
      for (const [{ data }, bits] of targets) {
        for (let i = 1; i < length; i++) {
          if (!(bits[i >>> 3]! & (1 << (i & 7)))) continue;
          const slot = slots[i]!;
          data.set(slot, undo ? null : data.get(slots[i - 1]!));
          table.touch(slot);
        }
      }
    };
    const bytes = slots.byteLength + targets.size * Math.ceil(length / 8);
    const undo = () => apply(true);
    const redo = () => apply(false);
    try {
      redo();
    } catch (e) {
      undo();
      throw e;
    }
    this.commit({ label: msg.history.fillBlanks, bytes, undo, redo }, table);
    return filled;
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
    if (changes.size > 0) this.commit({ label: msg.history.fillSeries, ...combine([changes]) }, table);
    return { filled, overwrite: 0 };
  }

  /** 範囲の値をタブ区切りのテキストにする（真偽値は TRUE / FALSE） */
  copyCells(tableId: string, cellRange: CellRange, confirmed = false): string {
    const table = this.table(tableId);
    const r = this.clampRange(table, cellRange);
    return copyRange(table, r, confirmed);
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
    const step = insertRowsStep(table, position, count);
    // 計算列に値が入る場合があるため、空行かどうかは再計算後に決める。
    const rows = range(position, position + count);
    this.commit({ label: msg.history.addRows(count, count.toLocaleString("ja-JP")), changesRows: !this.tableNeverInFile(table), ...step }, table, () => rows.every((r) => this.isBlankRow(table, r)));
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
          steps.push({ undo: () => restoreMeta(column, before, after.width), redo: () => restoreMeta(column, after, before.width) });
        }
      }
    }
    for (const step of steps) step.redo();
    steps.push(removeRowsStep(table, [0]));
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
      changesRows: !this.tableNeverInFile(table),
      ...removeRowsStep(table, rows),
    }, table);
  }

  /**
   * 重複している行（columnIds の列の値がすべて同じ行が上にある行）の、表示順の位置。テーブル全体を見る（絞り込みによらない）。
   * 比べられるのは入力の列だけ（計算列は入力の列から決まるので比べない）
   */
  private duplicateArgs(table: Table, columnIds: string[]): DuplicateArgs {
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
    const args = this.duplicateArgs(table, columnIds);
    const columns = columnIds.slice(0, 2).map((id) => this.column(table, id).column);
    const examples: DuplicatePreview["examples"] = [];
    const scan = scanPositions(args, (kept, removed) => {
      if (examples.length >= 3) return;
      const slot = table.order[kept]!;
      const values = columns.map(({ data, meta }) => {
        if (data.isNull(slot)) return "";
        const text = editText(meta, data.get(slot));
        if (text.length <= 48) return text;
        // UTF-16 のサロゲートペアを途中で切らない。
        return text.slice(0, 48).replace(/[\uD800-\uDBFF]$/, "") + "…";
      });
      examples.push({ kept, removed, values });
    });
    let step = scan.next();
    while (!step.done) {
      await pause();
      signal?.throwIfAborted();
      step = scan.next();
    }
    return { duplicates: step.value, remaining: table.rowCount - step.value, examples };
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
      changesRows: !this.tableNeverInFile(table),
      ...removeRowsStep(table, rows),
    }, table);
    return rows.length;
  }

  /**
   * keys の列の値で、テーブル全体の行を並べ替える（その時の1回だけ。元に戻すと前の順に戻る）。
   * 1つ目の列で並べ、同じ値の行は2つ目の列で、…
   */
  sortRows(tableId: string, keys: SortKey[], workers?: WorkerGroup): void | Promise<void> {
    const table = this.table(tableId);
    if (!table.group && table.readOnly) throw new EditError(readOnlyMessage(table.name));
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
        bytes: before.byteLength + after.byteLength,
        label: sortLabel(keys.map((k, i) => ({ name: columns[i]!.name, direction: k.direction }))),
        undo: () => {
          table.setOrder(before);
          table.markSorted(markBefore);
        },
        redo: apply,
      }, table.group ? null : table); // 集計表の並べ替えは読み取り専用でも取り消せる。
    };
    if (workers && workers.concurrency >= 2) {
      const inputs = keys.map((k, i) => ({ ...table.columns[columns[i]!.index]!, direction: k.direction }));
      return sortOrderParallel(table.order, table.rowCount, inputs, workers).then(finish);
    }
    finish(table.sortedOrder(keys.map((k, i) => ({ columnIndex: columns[i]!.index, direction: k.direction }))));
  }

  // ---- 列 ----

  previewSplitColumn(tableId: string, columnId: string, separator: string) {
    const table = this.editable(tableId);
    return previewSplit(table, this.column(table, columnId).column, separator);
  }

  splitColumn(tableId: string, columnId: string, separator: string): void {
    const table = this.editable(tableId);
    const { index, column } = this.column(table, columnId);
    const step = splitColumnStep(table, index, column, separator);
    this.commit({ label: msg.splitColumn.title, ...step }, table);
  }

  /** at 列目の前に、空の列を count 列足す。型は最初に入力した値で決める。足した列の id を返す */
  addColumns(tableId: string, at: number, count: number): string[] {
    const table = this.editable(tableId);
    if (!Number.isInteger(count) || count < 1) throw new EditError(msg.workbook.badColumnCount);
    const { columns, step } = insertColumnsStep(table, at, count);
    this.commit({ label: msg.history.addColumns(count, count.toLocaleString("ja-JP")), neutral: true, ...step }, table);
    return columns.map((c) => c.meta.id);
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
      ...removeColumnsStep(table, targets),
    }, table);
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
    const filters = updateChoiceFilters(table, before, after);
    this.commit({
      label: Object.keys(changes).every((k) => k === "summary") ? msg.history.changeSummary : msg.history.changeColumnSettings,
      bytes: cleared.bytes,
      undo: () => {
        cleared.undo();
        filters?.undo();
        restoreMeta(column, before);
        for (const r of rewritten) restoreMeta(r.column, r.before);
      },
      redo: () => {
        restoreMeta(column, after);
        for (const r of rewritten) restoreMeta(r.column, r.after);
        cleared.redo();
        filters?.redo();
      },
    }, lookOnly ? null : table);
  }

  selectionSummary(tableId: string, columnId: string, rowStart: number, rowEnd: number) {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    return selectionSummary(table, column, rowStart, rowEnd);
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
    const { failures, examples, timesDropped, datesDropped, rounded } = convertColumn(table, index, type, this.choiceContext());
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
      this.commit({ label: msg.history.changeType, undo: () => restoreMeta(column, before), redo: () => restoreMeta(column, after) }, table);
      return;
    }
    if (column.meta.validation?.kind === "number" && type !== "number" && type !== "currency") {
      throw new EditError(msg.validation.removeFirst);
    }
    const conversion = convertColumn(table, index, type, this.choiceContext());
    // 利用者が選んだ型なので、これからは値から決め直さない
    const step = this.changeTypeStep(table, column, { ...conversion.meta, autoType: false }, conversion.data);
    this.commit({ label: msg.history.changeType, ...step }, table);
  }

  private changeTypeStep(table: Table, column: TableColumn, meta: ColumnMeta, data: Column): Step {
    const before = { meta: column.meta, data: column.data };
    const after = { meta, data };
    const type = meta.type;
    const apply = (state: { meta: ColumnMeta; data: Column }) => {
      restoreMeta(column, state.meta, state === before ? after.meta.width : before.meta.width);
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
    const filters = updateChoiceFilters(table, before.meta, after.meta);
    return {
      bytes: swapBytes(before.data, after.data),
      undo: () => { apply(before); filters?.undo(); },
      redo: () => { apply(after); filters?.redo(); },
    };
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
      undo: () => restoreMeta(column, before),
      redo: () => restoreMeta(column, after),
    });
  }

  // ---- 定数 ----

  private constant(id: string): BookConstant {
    const c = this.constants.find((x) => x.meta.id === id);
    if (!c) throw new EditError(msg.workbook.constantNotFound);
    return c;
  }

  // ---- 履歴の時点 ----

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
    checkSnapshotSize([...this.snapshots, snapshot], this.blobs, book);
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
    const step = updateConstantStep(this.constant(id), changes, this.constants, this.tables, this.context);
    if (step) this.commit({ label: msg.history.changeConstant, ...step });
  }

  /** 定数を消す。計算列で使っていれば消さずに EditError */
  deleteConstant(id: string): void {
    const constant = this.constant(id);
    const users = constantUsers(this.tables, constant.meta.name);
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
    const added = insertColumnsStep(table, table.columns.length, 1);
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
      restoreMeta(column, state.meta);
      if (column.data !== state.data) {
        column.data = state.data;
        state.data.ensureLength(table.slotCount);
      }
      if (state.meta.formula === undefined) column.errors = undefined;
    };
    apply(after);
    const label = formula === null ? msg.history.removeFormula : before.meta.formula === undefined ? msg.history.makeFormula : msg.history.changeFormula;
    return { label, bytes: swapBytes(before.data, after.data), undo: () => apply(before), redo: () => apply(after) };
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
  // 行は表示順の位置（0 から）で、絞り込みによらず、すべての行を数える。値の型の確かめは src/macro/valueConversion.ts で済ませてから呼ぶ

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
      this.commit({ label, bytes: changes.bytes, undo: () => { changes.undo(); restoreMeta(column, before); }, redo: () => { changes.redo(); restoreMeta(column, after); } }, table);
    } else {
      this.commit({ label, ...combine([changes]) }, table);
    }
    return changes.size;
  }

  /** 表の最後に空の行を count 行足す */
  appendRows(tableId: string, count: number, label = msg.history.macro): void {
    const table = this.editable(tableId);
    if (!Number.isInteger(count) || count < 0) throw new EditError(msg.workbook.badRowPosition);
    if (count === 0) return;
    this.commit({ label, ...insertRowsStep(table, table.rowCount, count) }, table);
  }

  /** 表示順の位置 positions の行を消す（重なりは1つにまとめ、昇順に並べてから消す） */
  deleteRowsAt(tableId: string, positions: readonly number[], label = msg.history.macro): number {
    const table = this.editable(tableId);
    for (const p of positions) {
      if (!Number.isInteger(p) || p < 0 || p >= table.rowCount) throw new EditError(msg.macro.rowOutside(p, table.rowCount));
    }
    const rows = [...new Set(positions)].sort((a, b) => a - b);
    if (rows.length === 0) return 0;
    this.commit({ label, ...removeRowsStep(table, rows) }, table);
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
        options: makeOptions(labels, this.autoColors),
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
    this.commit({ label, undo: remove, redo: add }, table);
    return table.id;
  }

  // ---- 元に戻す／やり直し ----

  undo(): string | null {
    this.checkHistory(this.history.nextUndo, "undo");
    const command = this.history.undo();
    if (command) {
      this.changed(command);
      this.checkGroups(command, "undo");
    }
    return command?.label ?? null;
  }

  redo(): string | null {
    this.checkHistory(this.history.nextRedo, "redo");
    const command = this.history.redo();
    if (command) {
      this.changed(command);
      this.checkGroups(command, "redo");
    }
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

