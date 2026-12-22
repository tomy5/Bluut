import type { ColumnMeta } from "../../shared/schema";
import { RELATIVE_PERIODS, type FilterCondition, type RelativePeriod } from "../../shared/protocol";
import { filterKindLabel, filterLabels } from "../../shared/filterLabels";
import { msg } from "../../shared/i18n";

type Kind = FilterCondition["kind"];

/** 型ごとに使える条件（values は値の一覧が出せるときだけ）。計算列には「計算できない行」も足す */
export function kindsFor(column: ColumnMeta, valuesAvailable: boolean): Kind[] {
  const kinds = kindsForType(column.type, valuesAvailable);
  return [
    ...kinds,
    ...(column.validation ? (["validationErrors"] as const) : []),
    ...(column.formula !== undefined ? (["formulaErrors"] as const) : []),
    ...(column.type === "text" ? (["edgeSpace"] as const) : []),
    "duplicated",
  ];
}

function kindsForType(type: ColumnMeta["type"], valuesAvailable: boolean): Kind[] {
  switch (type) {
    case "text":
      return [...(valuesAvailable ? (["values"] as const) : []), "contains", "notContains", "equals", "notEquals", "startsWith", "endsWith", "regex", "empty", "notEmpty"];
    case "date":
    case "datetime":
      return [...(valuesAvailable ? (["values"] as const) : []), "range", "relative", "empty", "notEmpty"];
    case "choice":
    case "boolean":
      return ["values", "empty", "notEmpty"];
    case "number":
    case "currency":
      return ["range", "outside", "eq", "ne", "gt", "gte", "lt", "lte", "empty", "notEmpty"];
    default:
      return ["range", "empty", "notEmpty"];
  }
}

/** 範囲の入力の例 */
function rangeExample(type: ColumnMeta["type"]): string {
  switch (type) {
    case "date":
      return msg.filter.example("2026-12-06");
    case "time":
      return msg.filter.example("09:30");
    case "datetime":
      return msg.filter.example("2026-12-06 9:00");
    case "currency":
      return msg.filter.example("1000");
    default:
      return msg.filter.example("100");
  }
}

export function initialCondition(kind: Kind, previous?: FilterCondition): FilterCondition {
  switch (kind) {
    case "values": return { kind, values: [], empty: false };
    case "range":
    case "outside": return previous && "min" in previous ? { ...previous, kind } : { kind, min: "", max: "" };
    case "relative": return { kind, period: "today" };
    case "eq":
    case "ne":
    case "gt":
    case "gte":
    case "lt":
    case "lte": return { kind, value: previous && "value" in previous ? previous.value : "" };
    case "startsWith":
    case "endsWith":
    case "regex":
    case "notEquals":
    case "contains":
    case "notContains":
    case "equals": return { kind, text: previous && "text" in previous ? previous.text : "" };
    default: return { kind };
  }
}

export function FilterInputs({ column, value, change }: {
  column: ColumnMeta;
  value: FilterCondition;
  change: (next: FilterCondition) => void;
}) {
  if ("text" in value || "value" in value) {
    const text = "text" in value;
    return <>
      <input type="text" className="filter-input" data-autofocus data-testid={text ? "filter-text" : "filter-number"}
        aria-label={filterKindLabel(value.kind)} value={text ? value.text : value.value}
        placeholder={text ? msg.filter.textPlaceholder : rangeExample(column.type)}
        onChange={e => change(text ? { ...value, text: e.target.value } : { ...value, value: e.target.value })} />
      {text && value.kind !== "regex" && <p className="filter-note">
        {value.kind === "notContains" || value.kind === "notEquals" ? msg.filter.caseNoteNotContains : msg.filter.caseNote}
      </p>}
    </>;
  }
  if (value.kind === "relative") {
    const labels = filterLabels();
    return <select className="filter-input" data-autofocus data-testid="filter-period"
      aria-label={labels.relative} value={value.period}
      onChange={e => change({ kind: "relative", period: e.target.value as RelativePeriod })}>
      {RELATIVE_PERIODS.map(period => <option key={period} value={period}>{labels.periods[period]}</option>)}
    </select>;
  }
  if (value.kind === "range" || value.kind === "outside") {
    return (["min", "max"] as const).map(key => (
      <label key={key} className="filter-row">
        <input type="text" className="filter-input" value={value[key]}
          placeholder={rangeExample(column.type)} data-autofocus={key === "min" || undefined}
          data-testid={"filter-" + key} onChange={e => change({ ...value, [key]: e.target.value })} />
        <span className="filter-label">{value.kind === "outside"
          ? (key === "min" ? filterLabels().lt : filterLabels().gt)
          : (key === "min" ? msg.filter.atLeast : msg.filter.atMost)}</span>
      </label>
    ));
  }
  return null;
}
