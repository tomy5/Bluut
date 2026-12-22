import { msg } from "../shared/i18n";
import type { ColumnMeta } from "../shared/schema";
import { graphemeCount } from "../shared/textLimit";
import { compileSearch, MAX_QUERY_LENGTH } from "./search/matcher";
import { SearchTimeoutError, type MatchRunner } from "./search/find";
import { TextColumn } from "./store/column";
import type { Table, TableColumn } from "./store/table";
import { defaultContext, editText, parseInput } from "./types/values";

function pattern(query: string) {
  return { query, regex: true, validation: true };
}

// 設定画面とファイル読み込みで同じ検査を行う。
export function ruleError(rule: unknown, meta: ColumnMeta): string | null {
  const { invalid } = msg.validation;
  if (meta.formula !== undefined) return msg.validation.formula;
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return invalid;
  const { kind, value, min, max } = rule as Record<string, unknown>;
  if (kind === "length" || kind === "number") {
    if (Object.keys(rule).some((key) => !["kind", "min", "max"].includes(key))) return invalid;
    if (kind === "number" && meta.type !== "number" && meta.type !== "currency") return invalid;
    if (min === undefined && max === undefined) return invalid;
    for (const bound of [min, max]) {
      if (bound === undefined) continue;
      if (typeof bound !== "number" || !Number.isFinite(bound)) return invalid;
      if (kind === "length" && (!Number.isSafeInteger(bound) || bound < 0)) return invalid;
    }
    return typeof min === "number" && typeof max === "number" && min > max ? invalid : null;
  }
  if (typeof value !== "string" || !value || value.length > MAX_QUERY_LENGTH || Object.keys(rule).length !== 2) return invalid;
  if (kind === "regex") {
    const compiled = compileSearch(pattern(value));
    return compiled.ok ? null : compiled.message;
  }
  return kind === "contains" || kind === "startsWith" || kind === "endsWith" ? null : invalid;
}

type Runner = () => MatchRunner;
class ValidationWorkerError extends Error {}

function inRange(value: number, rule: { min?: number; max?: number }) {
  return (rule.min === undefined || value >= rule.min) && (rule.max === undefined || value <= rule.max);
}

// 手入力と既存データの検査で、空欄・文字列・正規表現の照合方法を共通にする。
async function checkInputs(meta: ColumnMeta, inputs: Iterable<string>, runner: Runner, mark?: (index: number) => void): Promise<boolean> {
  const rule = meta.validation;
  if (!rule) return true;
  let index = -1;
  if (rule.kind === "regex") {
    const options = pattern(rule.value);
    const batch: string[] = [];
    const indices: number[] = [];
    let size = 0;
    const flush = async () => {
      let hits: Uint8Array;
      try {
        hits = await runner().test(options, batch);
      } catch (error) {
        if (error instanceof SearchTimeoutError) throw error;
        throw new ValidationWorkerError(msg.validation.incomplete, { cause: error });
      }
      for (let i = 0; i < hits.length; i++) {
        if (hits[i]) continue;
        if (!mark) return false;
        mark(indices[i]!);
      }
      batch.length = indices.length = size = 0;
      return true;
    };
    for (const input of inputs) {
      index++;
      if (!input.trim()) continue;
      batch.push(input);
      if (mark) indices.push(index);
      size += input.length;
      if ((batch.length >= 16384 || size >= 1048576) && !(await flush())) return false;
    }
    return !batch.length || flush();
  }
  const context = defaultContext();
  for (const input of inputs) {
    index++;
    if (!input.trim()) continue;
    if ("value" in rule) {
      if (rule.kind === "contains" ? input.includes(rule.value) : input[rule.kind](rule.value)) continue;
    } else if (rule.kind === "length") {
      if (inRange(graphemeCount(input), rule)) continue;
    } else {
      const parsed = parseInput(meta, input, context);
      if (parsed.ok && typeof parsed.value === "number" && inRange(parsed.value, rule)) continue;
    }
    if (!mark) return false;
    mark(index);
  }
  return true;
}

export async function inputError(meta: ColumnMeta, inputs: Iterable<string>, runner: Runner): Promise<string | null> {
  try {
    return await checkInputs(meta, inputs, runner) ? null : msg.validation.mismatch(meta.name);
  } catch (error) {
    if (error instanceof SearchTimeoutError || error instanceof ValidationWorkerError) return error.message;
    throw error;
  }
}

// 絞り込み前の行を調べる。削除済みのスロットは数えず、表示順が変わっても印は値に追従する。
export async function inspectColumn(table: Table, column: TableColumn, meta: ColumnMeta, runner: Runner, singleSlot?: number) {
  const { data } = column;
  const rule = meta.validation!;
  const marks = new Uint8Array(singleSlot === undefined ? table.slotCount : 1);
  const length = singleSlot === undefined ? table.rowCount : 1;
  const slotAt = (i: number) => singleSlot ?? table.slot(i);
  let count = 0;
  const mark = (i: number) => {
    marks[singleSlot === undefined ? slotAt(i) : 0] = 1;
    count++;
  };
  if (rule.kind === "number") {
    // 表示用の丸めやパーセント表記の影響を受けないように実値を使う。
    for (let i = 0; i < length; i++) {
      const value = data.value(slotAt(i));
      if (typeof value === "number" && !inRange(value, rule)) mark(i);
    }
  } else if (data instanceof TextColumn && data.encoding === "dict" && data.dictionary().length * 4 < length) {
    // 繰り返しの多い列は、現存する値だけを1回ずつ検査し、違反を元の行に戻す。
    const dict = data.dictionary();
    const codes: number[] = [];
    const state = new Uint8Array(dict.length);
    for (let i = 0; i < length; i++) {
      const slot = table.slot(i);
      if (data.isNull(slot)) continue;
      const code = data.code(slot);
      if (!state[code]) {
        state[code] = 1;
        codes.push(code);
      }
    }
    await checkInputs(meta, codes.map((code) => dict[code]!), runner, (i) => { state[codes[i]!] = 2; });
    for (let i = 0; i < length; i++) {
      const slot = table.slot(i);
      if (!data.isNull(slot) && state[data.code(slot)] === 2) mark(i);
    }
  } else {
    function* texts() {
      for (let i = 0; i < length; i++) {
        const raw = data.value(slotAt(i));
        yield raw === null ? "" : editText(meta, raw);
      }
    }
    await checkInputs(meta, texts(), runner, mark);
  }
  return { marks, count };
}

const checked = new WeakMap<TableColumn, { data: TableColumn["data"]; meta: ColumnMeta; version: number; order: number }>();

export async function refreshViolations(table: Table, runner: Runner) {
  let changed = false;
  for (const column of table.columns) {
    const { meta, data, violations } = column;
    if (!meta.validation) {
      if (violations) {
        delete column.violations;
        changed = true;
      }
      checked.delete(column);
      continue;
    }
    const last = checked.get(column);
    if (last && last.meta.validation !== meta.validation &&
        [...table.filters, ...table.groups.flat()].some((f) => f.columnId === meta.id && f.condition.kind === "validationErrors")) {
      table.filterOutdated = true;
    }
    const same = last?.meta === meta && last.data === data && last.order === table.orderVersion;
    if (same && last.version === data.version) continue;
    changed = true;
    try {
      if (violations && same && last.version + 1 === data.version && data.lastSetVersion === data.version) {
        const slot = data.lastSetSlot;
        const next = await inspectColumn(table, column, meta, runner, slot);
        violations.count += next.count - violations.marks[slot]!;
        violations.marks[slot] = next.count;
      } else {
        column.violations = await inspectColumn(table, column, meta, runner);
      }
    } catch (error) {
      // 検査不能でも開いたブックや確定済みの編集は失わない。保存前に未検査を知らせる。
      if (!(error instanceof SearchTimeoutError || error instanceof ValidationWorkerError)) throw error;
      delete column.violations;
    }
    checked.set(column, { data, meta, order: table.orderVersion, version: data.version });
  }
  return changed;
}
