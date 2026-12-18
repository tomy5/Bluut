import type { Table, TableColumn } from "../../store/table";
import { editText, formatValue } from "../../types/values";

/** コピー中だけ列ごとに先頭の1024種類を再利用する。数値と -0 を区別する。 */
export function clipboardColumn(table: Table, column: TableColumn, wholeTable: boolean) {
  const { data, meta } = column;
  const edit = wholeTable || meta.type === "date" || meta.type === "datetime" || meta.type === "time";
  const decimals = edit ? undefined : table.autoDecimals(column);
  const exponent = !edit && meta.type === "number" ? table.autoExponent(column) : undefined;
  const cache = new Map<number, string>();
  return (slot: number): string => {
    const raw = data.value(slot);
    if (raw === null) return "";
    if (typeof raw === "string") return raw;
    if (Object.is(raw, -0)) return edit ? editText(meta, raw) : formatValue(meta, raw, decimals, exponent);
    const found = cache.get(raw);
    if (found !== undefined) return found;
    const value = edit ? editText(meta, raw) : formatValue(meta, raw, decimals, exponent);
    if (cache.size < 1024) cache.set(raw, value);
    return value;
  };
}
