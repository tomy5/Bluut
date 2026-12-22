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
      return Array.isArray(c.values) && c.values.every(v => typeof v === "string") && typeof c.empty === "boolean";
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
