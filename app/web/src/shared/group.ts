import { MAX_COLUMNS, SUMMARY_KINDS, type ColumnType, type SummaryKind } from "./schema";

export type GroupKind = Exclude<SummaryKind, "true" | "false"> | "rows";

export type GroupSpec = {
  sourceId: string;
  keys: string[];
  metrics: { kind: GroupKind; columnId: string; name: string }[];
};

const counts: readonly GroupKind[] = ["rows", "count", "empty", "distinct"];

export function groupKinds(type: ColumnType): readonly GroupKind[] {
  switch (type) {
    case "number":
    case "currency":
      return ["sum", "average", "median", "min", "max", ...counts];
    case "date":
    case "datetime":
    case "time":
      return ["min", "median", "max", ...counts];
    default:
      return counts;
  }
}

const kinds = new Set<string>(["rows", ...SUMMARY_KINDS.filter(k => k !== "true" && k !== "false")]);
const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;

/** 元の表・列が削除されていても、保存済みの集計結果は読める。参照先の確認は再集計時に行う。 */
export function isGroupSpec(value: unknown): value is GroupSpec {
  if (!value || typeof value !== "object") return false;
  const { sourceId, keys, metrics } = value as Partial<GroupSpec>;
  return nonEmpty(sourceId) && Array.isArray(keys) && Array.isArray(metrics)
    && keys.length > 0 && metrics.length > 0 && keys.length + metrics.length <= MAX_COLUMNS
    && keys.every(nonEmpty) && new Set(keys).size === keys.length
    && metrics.every(m => !!m && kinds.has(m.kind) && nonEmpty(m.name) && m.name === m.name.trim()
      && (m.kind === "rows" ? m.columnId === "" : nonEmpty(m.columnId)))
    && new Set(metrics.map(m => m.name)).size === metrics.length;
}
