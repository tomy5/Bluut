import { filterKindLabel, filterLabels } from "../shared/filterLabels";
import { msg } from "../shared/i18n";
import type { TableInfo, ColumnFilter } from "../shared/protocol";

export function filterSummary(table: TableInfo, filters: ColumnFilter[], groups: ColumnFilter[][]): string {
  const t = filterLabels();
  const describe = ({ columnId, condition: c }: ColumnFilter) => {
    const field = table.columns.find(column => column.id === columnId)?.name ?? msg.check.columnNotFound;
    const value = "text" in c ? c.text : "value" in c ? c.value
      : "min" in c ? c.min + " … " + c.max
      : c.kind === "relative" ? t.periods[c.period]
      : c.kind === "values" ? [...c.values, ...(c.empty ? [msg.filter.emptyCell] : [])].join(", ") : "";
    return [field, filterKindLabel(c.kind), value].filter(Boolean).join(" ");
  };
  const and = " " + t.and + " ";
  const parts = filters.map(describe);
  if (groups.length) parts.push("(" + groups.map(g => g.map(describe).join(and)).join(" " + t.or + " ") + ")");
  return parts.join(and);
}
