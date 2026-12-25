import { groupKinds, isGroupSpec, type GroupKind, type GroupSpec } from "../../shared/group";
import type { EngineResultMap } from "../../shared/protocol";
import { msg } from "../../shared/i18n";
import { DEFAULT_FORMAT, defaultWidth, type ColumnMeta } from "../../shared/schema";
import { CompensatedSum } from "../types/compensatedSum";
import { roundSignificant } from "../types/parseNumber";
import { createColumn } from "../store/column";
import { Table, type TableColumn } from "../store/table";
import type { CellRaw } from "../types/values";
import { EditError } from "../operations/steps";
import { medianOf } from "./summary";

function invalid(): never {
  throw new EditError(msg.group.invalid);
}

/** 集計と要更新の判定で同じ末尾を使う。集計に使う列のエラーは空値でも除外件数に含める。 */
export function groupRowCount(source: Table, checks: Uint32Array[]): number {
  const end = source.dataRows();
  if (checks.length) {
    for (let n = source.viewCount(); n > end; n--) {
      const slot = source.viewSlot(n - 1);
      if (checks.some(at => at[slot])) return n;
    }
  }
  return end;
}

/** 元の絞り込みや並び順に触れず、集計に使った行のうち1ページだけを返す。 */
export function groupDetails(source: Table | undefined, result: Table, row: number, start: number): EngineResultMap["groupDetails"] {
  const spec = result.group;
  if (!source || !spec || source.id !== spec.sourceId) return { ok: false, message: msg.group.missing };
  if (result.groupStale) return { ok: false, message: msg.group.refreshDetails };
  if (!Number.isInteger(row) || row < 0 || row >= result.viewCount() || !Number.isInteger(start) || start < 0) {
    return { ok: false, message: msg.group.invalid };
  }
  const byId = new Map(source.columns.map(c => [c.meta.id, c]));
  const inputs = new Set([...spec.keys, ...spec.metrics.filter(m => m.kind !== "rows").map(m => m.columnId)]);
  const checks: Uint32Array[] = [];
  for (const id of inputs) {
    const column = byId.get(id);
    if (!column) return { ok: false, message: msg.group.refreshDetails };
    if (column.errors) checks.push(column.errors.at);
  }
  const target = result.viewSlot(row);
  const keys = spec.keys.map((id, i) => ({ data: byId.get(id)!.data, value: result.columns[i]!.data.value(target) }));
  const end = groupRowCount(source, checks);
  const rows = [];
  const limit = Math.min(50, Math.max(1, Math.floor(2000 / source.columns.length)));
  let next: number | null = null;
  let chars = 0;
  // 最初の未表示行を次の開始位置にする。全件の索引を保持せず、先頭から数え直さない。
  outer: for (let r = start; r < end; r++) {
    const slot = source.viewSlot(r);
    for (const at of checks) if (at[slot]) continue outer;
    for (const key of keys) if (key.data.value(slot) !== key.value) continue outer;
    if (rows.length >= limit || chars >= 500_000) { next = r; break; }
    const values = source.readRows(r, 1).map(c => c[0]!);
    for (const error of source.errorMessages(r, 1) ?? []) values[error.col] = error.messages[0]!;
    for (const text of values) chars += text.length;
    rows.push({ number: source.viewPosition(r) + 1, values });
  }
  if (!rows.length) return { ok: false, message: msg.group.refreshDetails };
  return { ok: true, source: source.name, headers: source.columns.map(c => c.meta.name), rows, next };
}

/** 元の表示順で同じグループの行を連続した領域に詰める。行ごとのオブジェクトや、指標ごとの行リストは作らない。 */
function partition(source: Table, keys: TableColumn[], inputs: Set<TableColumn>) {
  const checks = [...inputs].flatMap(c => c.errors ? [c.errors.at] : []);
  const rows = groupRowCount(source, checks);
  const groups = new Map<CellRaw | null, number>();
  const single = keys.length === 1 ? keys[0]!.data : null;
  const groupAt = new Uint32Array(rows);
  const offsets = new Uint32Array(rows + 1);
  let errors = 0;
  outer: for (let row = 0; row < rows; row++) {
    const slot = source.viewSlot(row);
    for (const at of checks) {
      if (at[slot]) {
        errors++;
        continue outer;
      }
    }
    // 複合キーは文字列中の区切り、空値、数値を混同しない。
    const key = single ? single.value(slot) : JSON.stringify(keys.map(c => c.data.value(slot)));
    let group = groups.get(key);
    if (group === undefined) {
      group = groups.size + 1;
      groups.set(key, group);
    }
    groupAt[row] = group;
    offsets[group]!++;
  }
  for (let g = 1; g <= groups.size; g++) offsets[g]! += offsets[g - 1]!;
  const slots = new Uint32Array(rows - errors);
  // 末尾から埋めると各グループの終了位置が開始位置に戻る。
  for (let row = rows - 1; row >= 0; row--) {
    const group = groupAt[row]!;
    if (group) slots[--offsets[group]!] = source.viewSlot(row);
  }
  return { slots, starts: offsets.subarray(1, groups.size + 1), errors };
}

function aggregate(kind: GroupKind, input: TableColumn | null, slots: Uint32Array, start: number, end: number) {
  if (kind === "rows") return end - start;
  if (!input) return invalid();
  const distinct = kind === "distinct" ? new Set<CellRaw>() : null;
  const sum = kind === "sum" || kind === "average" ? new CompensatedSum() : null;
  const values = kind === "median" ? new Float64Array(end - start) : null;
  let count = 0;
  let result = kind === "min" ? Infinity : kind === "max" ? -Infinity : 0;
  for (let i = start; i < end; i++) {
    const v = input.data.value(slots[i]!);
    if (v === null) continue;
    distinct?.add(v);
    if (typeof v === "number") {
      if (values) values[count] = v;
      else if (kind === "min") result = Math.min(result, v);
      else if (kind === "max") result = Math.max(result, v);
      else sum?.add(v);
    }
    count++;
  }
  if (distinct) return distinct.size;
  if (kind === "count") return count;
  if (kind === "empty") return end - start - count;
  if (!count && kind !== "sum") return null;
  if (sum) result = roundSignificant(sum.total());
  if (kind === "average") result /= count;
  if (values) result = medianOf(values.subarray(0, count), input.meta.type);
  return Number.isFinite(result) ? result : invalid();
}

export function groupTable(source: Table, spec: GroupSpec, id: string, name: string, limit = Infinity) {
  if (!isGroupSpec(spec) || source.id !== spec.sourceId) invalid();
  const columns = new Map(source.columns.map(c => [c.meta.id, c]));
  const keys = spec.keys.map(key => columns.get(key) ?? invalid());
  const names = new Set(keys.map(c => c.meta.name));
  const inputs = new Set(keys);
  const metrics = spec.metrics.map(m => {
    if (names.has(m.name)) invalid();
    const input = m.kind === "rows" ? null : columns.get(m.columnId) ?? invalid();
    if (input) {
      if (!groupKinds(input.meta.type).includes(m.kind)) invalid();
      inputs.add(input);
    }
    return { ...m, input };
  });
  const { starts, slots, errors } = partition(source, keys, inputs);
  const table = new Table(id, name);
  table.readOnly = true;
  // プレビューは全グループ数を返し、値を作るのは先頭の数組だけ。
  const size = Math.min(starts.length, limit);
  table.resetOrder(size);
  // 型・表示形式・選択肢だけを引き継ぐ。式や入力規則は結果に持ち込まない。
  function append(label: string, from: ColumnMeta | undefined, metric = false) {
    const type = from?.type ?? "number";
    const meta: ColumnMeta = {
      id: table.newColumnId(), name: label, type, width: from?.width ?? defaultWidth(type),
      format: { ...(from?.format ?? DEFAULT_FORMAT) }, options: from?.options.map(option => ({ ...option })) ?? [],
    };
    if (metric && type === "number") meta.format.thousands = true;
    const data = createColumn(type);
    table.columns.push({ meta, data });
    return data;
  }
  for (const key of keys) {
    const data = append(key.meta.name, key.meta);
    for (const start of starts.subarray(0, size)) data.push(key.data.value(slots[start]!));
  }
  for (const { kind, name: label, input } of metrics) {
    const count = kind === "rows" || kind === "count" || kind === "distinct" || kind === "empty";
    const data = append(label, count ? undefined : input?.meta, true);
    for (let g = 0; g < size; g++) {
      data.push(aggregate(kind, input, slots, starts[g]!, starts[g + 1] ?? slots.length));
    }
  }
  return { table, errors, count: starts.length };
}
