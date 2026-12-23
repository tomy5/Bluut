import { parallelFormula } from "./parallelFormula";
import { terminateWorkers, type WorkerGroup } from "../parallel";
// テーブルの計算列を計算する。
// 計算列（meta.formula のある列）は、ほかの列と同じく型付きの列に値を持ち、行ごとのエラーの理由を別に持つ。
// 既存セルだけの変更では行内で完結する計算をその行に限定する。依存先を先に計算する
// （LOOKUP・EXISTS でほかのテーブルの列を使うときも同じ。テーブルをまたいで順を決める）。

import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import type { ColumnMeta } from "../../shared/schema";
import { createColumn, type Column } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import type { CellRaw } from "../types/values";
import { RowError, columnShapeOf, compileFormula, tableRefKey, type AggregateRows, type Compiled, type FormulaColumn, type FormulaEnv, type FormulaTable } from "./compile";
import { FormulaError, columnRefText, formulasOf, referencedColumns, referencedNames, tokenize } from "./parse";
import { msg } from "../../shared/i18n";

/** 計算列の行ごとのエラー。at[スロット] は messages の番号 + 1（0 はエラーなし） */
export type FormulaErrors = {
  at: Uint32Array;
  messages: string[];
  count: number;
  ids: Map<string, number>;
  uses: number[];
  free: number[];
};

function recordError(errors: FormulaErrors, slot: number, message: string) {
  let id = errors.ids.get(message);
  if (id === undefined) {
    id = errors.free.pop() ?? errors.messages.length + 1;
    errors.messages[id - 1] = message;
    errors.ids.set(message, id);
    errors.uses[id - 1] = 0;
  }
  errors.at[slot] = id;
  errors.uses[id - 1]!++;
  errors.count++;
}

/** 行の配列を共有し、診断・集計が変更を識別するための外側のオブジェクトだけ更新する。 */
function updateError(column: TableColumn, slot: number, message: string | null) {
  const previous = errorAt(column, slot);
  if (previous === message) return;
  const errors = column.errors ? { ...column.errors } : newErrors(column.data.length);
  if (previous !== null) {
    const id = errors.at[slot]!;
    errors.at[slot] = 0;
    errors.count--;
    if (--errors.uses[id - 1]! === 0) {
      errors.ids.delete(previous);
      errors.messages[id - 1] = "";
      errors.free.push(id);
    }
  }
  if (message !== null) recordError(errors, slot, message);
  column.errors = errors.count ? errors : undefined;
}

function newErrors(size: number): FormulaErrors {
  return { at: new Uint32Array(size), messages: [], count: 0, ids: new Map(), uses: [], free: [] };
}

/** 列のエラーの理由（なければ null） */
export function errorAt(column: TableColumn, slot: number): string | null {
  const e = column.errors;
  if (!e) return null;
  const i = e.at[slot] ?? 0;
  return i === 0 ? null : e.messages[i - 1]!;
}

/** ブックの定数（値は data の 0 番目に1つだけ持つ） */
export type FormulaConstants = readonly { meta: ColumnMeta; data: Column }[];

/**
 * 集計の関数で集める行。値の入っている最後の行まで（計算列の値は見ない。計算列は表の下の空の行にも値を出すことがあるため）。
 * view：見えている行だけ（集計行の式。絞り込み中は条件に合う行）。そうでなければすべての行（計算列の中。絞り込みで値が変わらないように）
 */
export function aggregateRows(table: Table, view: boolean): AggregateRows {
  const inputs = table.columns.filter((c) => c.meta.formula === undefined);
  const slotOf = view ? (r: number) => table.viewSlot(r) : (r: number) => table.slot(r);
  let n = view ? table.viewCount() : table.rowCount;
  // 数式のない列が1つもない（計算列だけの表）ときは、値の入った最後の行を決められないので、すべての行を集める
  while (inputs.length > 0 && n > 0) {
    const slot = slotOf(n - 1);
    if (inputs.some((c) => !c.data.isNull(slot))) break;
    n--;
  }
  return {
    count: n,
    slot: slotOf,
    rowNumber: view ? (r) => table.viewPosition(r) + 1 : (r) => r + 1,
  };
}

/** 数式から見える列（計算列なら、行のエラーの理由も読めるように） */
function formulaColumn(c: TableColumn): FormulaColumn {
  const fc: FormulaColumn = { meta: c.meta, data: c.data };
  if (c.meta.formula !== undefined) fc.errorAt = (slot) => errorAt(c, slot);
  return fc;
}

/** tables：ブックのテーブル（ほかのテーブルの列を LOOKUP・EXISTS で使うため。省くと table だけ） */
export function envFor(table: Table, today: number, constants: FormulaConstants, summary = false, tables: readonly Table[] = [table]): FormulaEnv {
  let rows: AggregateRows | null = null;
  return {
    today,
    customFunctions: table.customFunctions,
    // 集める行は、集計の関数を使うときに初めて数える
    get rows() {
      return (rows ??= aggregateRows(table, summary));
    },
    ...(summary && { summary: true }),
    constant: (name) => constants.find((c) => c.meta.name === name) ?? null,
    column: (name) => {
      const c = table.columns.find((x) => x.meta.name === name);
      return c ? formulaColumn(c) : null;
    },
    table: (name): FormulaTable | null => {
      const t = tables.find((x) => x.name === name) ?? (table.name === name ? table : null);
      if (!t) return null;
      return {
        id: t.id,
        name: t.name,
        own: t === table,
        column: (col) => {
          const c = t.columns.find((x) => x.meta.name === col);
          return c ? formulaColumn(c) : null;
        },
        rowCount: t.rowCount,
        slot: (r) => t.slot(r),
        orderVersion: t.orderVersion,
      };
    },
  };
}

/** ブックの中の列を表す文字（テーブルの id と列の id） */
const keyOf = (table: Table, column: TableColumn) => tableRefKey(table.id, column.meta.id);

type FormulaSource = string | ReturnType<typeof tokenize>;
type Dependency = { table: Table; column: TableColumn; source: FormulaSource; refs: Set<string> };

/** 参照先の抽出とコンパイルに同じトークン列を使う。型は参照先の計算後に確定する。 */
function bookRefs(tables: readonly Table[]) {
  const out = new Map<string, Dependency>();
  for (const table of tables) {
    for (const column of table.columns) {
      if (column.meta.formula === undefined) continue;
      let source: FormulaSource = column.meta.formula;
      try {
        source = tokenize(source);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        // 読めない式は元の文字列を残し、列の評価時に通常のエラーを表示する。
      }
      out.set(keyOf(table, column), { table, column, source, refs: refsOfFormula(tables, table, source) });
    }
  }
  return out;
}

function reverseRefs(graph: Map<string, Dependency>) {
  const users = new Map<string, string[]>();
  for (const [key, { refs }] of graph) for (const ref of refs) {
    const list = users.get(ref);
    if (list) list.push(key);
    else users.set(ref, [key]);
  }
  return users;
}

/** 数式が使っている列（ブックの中で見つかったものだけ。読めなければ空） */
function columnsOfFormula(tables: readonly Table[], table: Table, source: FormulaSource): { table: Table; column: TableColumn }[] {
  const out: { table: Table; column: TableColumn }[] = [];
  for (const ref of referencedColumns(source)) {
    const t = ref.table === undefined ? table : (tables.find((x) => x.name === ref.table) ?? (table.name === ref.table ? table : null));
    const c = t?.columns.find((x) => x.meta.name === ref.name);
    if (t && c) out.push({ table: t, column: c });
  }
  return out;
}

/** 数式が使っている列（ブックの中の列を表す文字。読めなければ空） */
function refsOfFormula(tables: readonly Table[], table: Table, source: FormulaSource): Set<string> {
  return new Set(columnsOfFormula(tables, table, source).map((r) => keyOf(r.table, r.column)));
}

/** ブックの数式（計算列の数式と、集計行の集計の式）のどれかが使っている列 */
export function columnsUsedByFormulas(tables: readonly Table[]): Set<TableColumn> {
  const used = new Set<TableColumn>();
  for (const table of tables) {
    for (const { meta } of table.columns) {
      for (const { source } of formulasOf(meta)) for (const r of columnsOfFormula(tables, table, source)) used.add(r.column);
    }
  }
  return used;
}

/** ブックの中の列 key を（計算列を通して）使っている計算列（ブックの中の列を表す文字） */
function usersOf(users: Map<string, string[]>, key: string): Set<string> {
  const found = new Set<string>();
  const queue = [key];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const user of users.get(id) ?? []) {
      if (!found.has(user)) {
        found.add(user);
        queue.push(user);
      }
    }
  }
  return found;
}

/**
 * 数式を確かめる（書き方・型・循環参照）。正しければ型と参照を返し、正しくなければ FormulaError。
 * column：数式を付ける列（その列自身や、その列を使う計算列を参照すると循環になる。ほかのテーブルを通しても同じ）
 */
export function checkFormula(table: Table, column: TableColumn, source: string, today: number, constants: FormulaConstants = [], tables: readonly Table[] = [table]): Compiled {
  if (referencedNames(source).includes(column.meta.name)) throw new FormulaError(msg.formula.selfReference);
  const compiled = compileFormula(source, envFor(table, today, constants, false, tables));
  const self = keyOf(table, column);
  // この列を（計算列を通して）使っている列を参照していれば循環になる
  const graph = bookRefs(tables.includes(table) ? tables : [...tables, table]);
  return checkCycle(table, column, compiled, tables, usersOf(reverseRefs(graph), self));
}

function checkCycle(table: Table, column: TableColumn, compiled: Compiled, tables: readonly Table[], users: Set<string>) {
  for (const id of compiled.refs) {
    if (id === column.meta.id) throw new FormulaError(msg.formula.selfReference);
    if (users.has(tableRefKey(table.id, id))) {
      const name = table.columns.find((c) => c.meta.id === id)?.meta.name ?? id;
      throw new FormulaError(msg.formula.circular(name));
    }
  }
  for (const key of compiled.tableRefs) {
    if (!users.has(key)) continue;
    const [tableId, columnId] = key.split("\u0000");
    const t = tables.find((x) => x.id === tableId);
    const c = t?.columns.find((x) => x.meta.id === columnId);
    throw new FormulaError(msg.formula.circularTable(t && c ? columnRefText(t.name, c.meta.name) : key));
  }
  return compiled;
}

/** 集計行の集計の式を確かめる。正しければ型と参照を返し、正しくなければ FormulaError */
export function checkSummaryFormula(table: Table, source: string, today: number, constants: FormulaConstants = [], tables: readonly Table[] = [table]): Compiled {
  return compileFormula(source, envFor(table, today, constants, true, tables));
}

/** この列を（計算列を通して）使っている、同じテーブルの計算列の id */
export function dependentsOf(table: Table, columnId: string): Set<string> {
  const users = usersOf(reverseRefs(bookRefs([table])), tableRefKey(table.id, columnId));
  return new Set([...users].map((key) => key.split("\u0000")[1]!));
}

/** ほかのテーブルで、この列を数式（計算列の数式か集計行の式）に書いている列 */
export function foreignUsersOf(tables: readonly Table[], table: Table, columnId: string): { table: Table; column: TableColumn }[] {
  const key = tableRefKey(table.id, columnId);
  const out: { table: Table; column: TableColumn }[] = [];
  for (const t of tables) {
    if (t === table) continue;
    for (const c of t.columns) {
      const sources = [c.meta.formula, c.meta.summaryFormula].filter((f): f is string => f !== undefined);
      if (sources.some((f) => refsOfFormula(tables, t, f).has(key))) out.push({ table: t, column: c });
    }
  }
  return out;
}

/** ほかのテーブルで、このテーブルの列を数式に書いている列 */
export function tableUsersOf(tables: readonly Table[], table: Table): { table: Table; column: TableColumn }[] {
  const out: { table: Table; column: TableColumn }[] = [];
  for (const t of tables) {
    if (t === table) continue;
    for (const c of t.columns) {
      const sources = [c.meta.formula, c.meta.summaryFormula].filter((f): f is string => f !== undefined);
      if (sources.some((f) => referencedColumns(f).some((r) => r.table === table.name))) out.push({ table: t, column: c });
    }
  }
  return out;
}

type Calculation = { table: Table; column: TableColumn; compiled: Compiled | null; problem: string | null };

/** 参照先がそろった列を順に渡す。循環に巻き込まれた列だけは従来と同じ順で理由を調べる。 */
function* calculationPlan(tables: readonly Table[], today: number, constants: FormulaConstants): Generator<Calculation> {
  const graph = bookRefs(tables);
  const users = reverseRefs(graph);
  const waiting = new Map<string, number>();
  const ready: string[] = [];
  for (const [key, { refs }] of graph) {
    let count = 0;
    for (const ref of refs) if (graph.has(ref)) count++;
    if (count) waiting.set(key, count);
    else ready.push(key);
  }
  for (let i = 0; i < ready.length; i++) {
    for (const user of users.get(ready[i]!) ?? []) {
      const count = waiting.get(user)! - 1;
      if (count) waiting.set(user, count);
      else {
        waiting.delete(user);
        ready.push(user);
      }
    }
  }
  for (const key of [...ready, ...waiting.keys()]) {
    const { table, column, source } = graph.get(key)!;
    let compiled: Compiled | null = null;
    let problem: string | null = null;
    try {
      if (waiting.has(key) && referencedNames(column.meta.formula!).includes(column.meta.name)) {
        throw new FormulaError(msg.formula.selfReference);
      }
      const result = compileFormula(source, envFor(table, today, constants, false, tables));
      compiled = waiting.has(key) ? checkCycle(table, column, result, tables, usersOf(users, key)) : result;
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      problem = msg.formula.invalid(e.message);
    }
    yield { table, column, compiled, problem };
  }
}

type CellEdit = { table: Table; columnId: string; slot: number; blankChanged: boolean };
type Scope = "row" | "all";

/** 変更の範囲を依存先から順に伝える。変更のない列は記録しない。 */
export function recalcBook(tables: readonly Table[], today: number, constants: FormulaConstants = [], edit?: CellEdit): void {
  if (!tables.some((t) => t.columns.some((c) => c.meta.formula !== undefined))) return;
  const changes = new Map<string, Scope>();
  if (edit) changes.set(tableRefKey(edit.table.id, edit.columnId), "row");
  for (const item of calculationPlan(tables, today, constants)) {
    const { table, column } = item;
    const scope = recalcColumn(item, edit, changes);
    if (edit && scope) changes.set(keyOf(table, column), scope);
  }
}

/** 全列の再計算。依存する列を先に確定し、同じ列の中で独立した行だけを分担する。 */
export async function recalcBookParallel(tables: readonly Table[], today: number, constants: FormulaConstants, group: WorkerGroup) {
  const workers: Worker[] = [];
  try {
    const changes = new Map<string, Scope>();
    for (const item of calculationPlan(tables, today, constants)) {
      const { table, column, compiled } = item;
      if (compiled && table.rowCount >= 300_000 && group.concurrency >= 2) {
        const shape = columnShapeOf(compiled.type);
        if (shape.type === column.meta.type && (!shape.currency || shape.currency === column.meta.format.currency)
          && await parallelFormula(table, column, compiled, today, group, workers)) continue;
      }
      recalcColumn(item, undefined, changes);
    }
  } finally {
    terminateWorkers(workers);
  }
}

function affectedRows(table: Table, formula: Compiled, changes: ReadonlyMap<string, Scope>, edit: CellEdit): Scope | undefined {
  if (formula.volatile) return "all";
  // 直接参照していない列でも、末尾の空行が増減すると集計対象が変わる。
  if (formula.hasAggregate && table === edit.table && edit.blankChanged) return "all";
  for (const key of formula.tableRefs) if (changes.has(key)) return "all";
  let scope: Scope | undefined;
  for (const id of formula.refs) {
    const source = changes.get(tableRefKey(table.id, id));
    if (!source) continue;
    if (source === "all" || formula.hasAggregate || formula.lookupTargets.has(id)) return "all";
    scope = "row";
  }
  return scope;
}

/** テーブルの計算列をすべて計算する。計算列がなければ何もしない */
export function recalcTable(table: Table, today: number, constants: FormulaConstants = []): void {
  recalcBook([table], today, constants);
}

function recalcColumn({ table, column, compiled, problem }: Calculation,
  edit: CellEdit | undefined, changes: ReadonlyMap<string, Scope>): Scope | undefined {
  const n = table.rowCount;
  // 式の結果の型が変わったら（使っている列の型を変えたときなど）、列をその型で作り直す
  if (compiled) {
    const shape = columnShapeOf(compiled.type);
    const meta = column.meta;
    if (meta.type !== shape.type || (shape.currency && meta.format.currency !== shape.currency)) {
      edit = undefined;
      column.meta = { ...meta, type: shape.type, format: { ...meta.format, ...(shape.currency && { currency: shape.currency }) } };
      if (meta.type !== shape.type) {
        column.data = createColumn(shape.type);
        column.data.ensureLength(table.slotCount);
      }
    }
  }

  const data = column.data;
  data.ensureLength(table.slotCount);
  const type = column.meta.type;
  const scope = edit && compiled ? affectedRows(table, compiled, changes, edit) : "all";
  if (!scope) return undefined;
  const partial = scope === "row";
  const slots = partial ? Uint32Array.of(edit!.slot) : table.order;
  const rows = partial ? 1 : n;

  // 集計関数だけの式は結果の丸めも一度で済む。エラーは通常の経路で行ごとに記録する。
  if (compiled?.aggregateOnly && rows > 0) {
    const result = compiled.evaluate(slots[0]!);
    if (typeof result === "number" || result === null) {
      for (let r = 0; r < rows; r++) {
        const slot = slots[r]!;
        if (data.value(slot) !== result) data.set(slot, result);
      }
      column.errors = undefined;
      return scope;
    }
  }
  let errors: FormulaErrors | undefined;
  let sameErrors = true;
  for (let r = 0; r < rows; r++) {
    const slot = slots[r]!;
    let failure: string | null = null;
    let raw: CellRaw | null;
    if (!compiled) {
      failure = problem;
      raw = null;
    } else {
      const v = compiled.evaluate(slot);
      if (v instanceof RowError) {
        failure = v.message;
        raw = null;
      } else if (v === null) {
        raw = null;
      } else if (typeof v === "boolean") {
        raw = v ? 1 : 0;
      } else if (typeof v === "string") {
        if (type !== "text") raw = null;
        else if (v.length > MAX_TEXT_LENGTH) {
          failure = msg.formula.resultTooLong(MAX_TEXT_LENGTH.toLocaleString("ja-JP"));
          raw = null;
        } else raw = v === "" ? null : v;
      } else raw = v;
    }
    if (partial) updateError(column, slot, failure);
    else if (failure !== null) {
      if (sameErrors && errorAt(column, slot) !== failure) sameErrors = false;
      errors ??= newErrors(data.length);
      recordError(errors, slot, failure);
    }
    // 値が変わったときだけ書く（変わらなければ、保存が要る印を付けない）
    const before = data.isNull(slot) ? null : data.get(slot);
    if (before !== raw) data.set(slot, raw);
  }
  // 行の追加後は、既存エラーが同じでも新しいスロットを記録できる配列が必要。
  if (!partial && (!sameErrors || column.errors?.count !== errors?.count || column.errors?.at.length !== errors?.at.length)) {
    column.errors = errors;
  }
  return scope;
}
