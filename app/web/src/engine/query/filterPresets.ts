import type { ColumnMeta } from "../../shared/schema";
import type { Table } from "../store/table";
import { RELATIVE_PERIODS, type ColumnFilter, type SavedFilter } from "../../shared/protocol";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFilter(value: unknown): value is ColumnFilter {
  if (!object(value) || typeof value.columnId !== "string" || !value.columnId.trim()) return false;
  const c = value.condition;
  if (!object(c)) return false;
  switch (c.kind) {
    case "contains": case "notContains": case "equals": case "notEquals":
    case "startsWith": case "endsWith": case "regex":
      return typeof c.text === "string" && c.text.length > 0;
    case "eq": case "ne": case "gt": case "gte": case "lt": case "lte":
      return typeof c.value === "string" && !!c.value.trim();
    case "range": case "outside":
      return typeof c.min === "string" && typeof c.max === "string" && !!(c.min.trim() || c.max.trim());
    case "values":
      return Array.isArray(c.values) && c.values.every(v => typeof v === "string") && typeof c.empty === "boolean"
        && (c.choiceIds === undefined || (Array.isArray(c.choiceIds) && c.choiceIds.length === c.values.length
          && c.choiceIds.every(id => id === null || (Number.isInteger(id) && id > 0 && id <= 0xffff))));
    case "relative":
      return RELATIVE_PERIODS.some(period => period === c.period);
    case "empty": case "notEmpty": case "formulaErrors": case "validationErrors": case "edgeSpace": case "duplicated":
      return true;
    default:
      return false;
  }
}

/** 削除済みの列を参照する条件も残す。列の存在と型は適用時に検査する。 */
export function isSavedFilters(value: unknown): value is SavedFilter[] {
  if (!Array.isArray(value)) return false;
  const names = new Set<string>();
  for (const item of value) {
    if (!object(item)) return false;
    const { name, filters, groups } = item;
    if (typeof name !== "string" || !name || name.trim() !== name || names.has(name)) return false;
    names.add(name);
    if (!Array.isArray(filters) || !filters.every(isFilter) ||
        new Set(filters.map(f => f.columnId)).size !== filters.length) return false;
    if (!Array.isArray(groups) || (!filters.length && !groups.length)) return false;
    for (const group of groups) {
      if (!Array.isArray(group) || !group.length || !group.every(f => isFilter(f) && f.condition.kind !== "duplicated")) return false;
    }
  }
  return true;
}

/** 画面と従来の形式9は名前のみ。初回だけ名前からIDを解決し、以降は同名や同じ番号の再利用を追わない。 */
export function bindChoices(columns: readonly ColumnMeta[]) {
  const byId = new Map(columns.map(c => [c.id, c]));
  return (f: ColumnFilter): ColumnFilter => {
    const c = f.condition;
    if (c.kind !== "values") return f;
    const column = byId.get(f.columnId);
    if (!column || (!c.choiceIds && column.type !== "choice")) return f;
    const options = column.type === "choice" ? column.options : [];
    const names = new Map(options.map(o => [o.id, o.label]));
    const ids = new Map(options.map(o => [o.label, o.id]));
    const choiceIds = c.values.map((label, i) => {
      if (!c.choiceIds) return ids.get(label) ?? null;
      const id = c.choiceIds[i];
      return id && names.has(id) ? id : null;
    });
    const values = choiceIds.map((id, i) => id === null ? c.values[i]! : names.get(id)!);
    return { ...f, condition: { ...c, values, choiceIds } };
  };
}

export function bindSavedChoices(saved: SavedFilter[], columns: readonly ColumnMeta[]): SavedFilter[] {
  const bind = bindChoices(columns);
  return saved.map(p => ({ ...p, filters: p.filters.map(bind), groups: p.groups.map(g => g.map(bind)) }));
}

/** 選択肢の変更と一緒に条件も戻す。後から別の絞り込みに替えた場合はその条件を維持する。 */
export function updateChoiceFilters(table: Table, before: ColumnMeta, after: ColumnMeta) {
  if (before.type !== "choice" || (before.options === after.options && after.type === "choice")) return;
  if (!table.savedFilters.length && !table.filters.length && !table.groups.length) return;
  const saved = table.savedFilters;
  const next = bindSavedChoices(saved, [after]);
  let active: Pick<Table, "filters" | "groups" | "filterRevision">;
  function refresh(meta: ColumnMeta) {
    const bind = bindChoices([meta]);
    table.filters = table.filters.map(bind);
    table.groups = table.groups.map(g => g.map(bind));
  }
  function redo() {
    active = { filters: table.filters, groups: table.groups, filterRevision: table.filterRevision };
    table.savedFilters = next;
    refresh(after);
  }
  redo();
  return {
    redo,
    undo() {
      table.savedFilters = saved;
      if (active.filterRevision === table.filterRevision) {
        table.filters = active.filters;
        table.groups = active.groups;
      } else refresh(before);
    },
  };
}
