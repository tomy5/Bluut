import { msg } from "../../shared/i18n";
import { CONSTANT_TYPES, type ConstantChanges, type ConstantInfo, type ConstantType } from "../../shared/protocol";
import { TYPE_LABELS, type ColumnMeta } from "../../shared/schema";
import { FormulaError, todayDays } from "../formula/compile";
import { formulasOf, referencedConstants, renameConstantInFormula, rewriteFormulas, type FormulaKey } from "../formula/parse";
import { checkFormula, checkSummaryFormula } from "../formula/recalc";
import { swapBytes, createColumn } from "../store/column";
import { MAX_CONSTANT_MEMO, type BookConstant } from "../store/constant";
import type { Table, TableColumn } from "../store/table";
import { editText, formatValue, parseInput, type ParseContext } from "../types/values";
import { EditError, restoreMeta, type Step } from "./steps";

export function constantInfo(tables: readonly Table[], c: BookConstant): ConstantInfo {
  const raw = c.data.isNull(0) ? null : c.data.get(0);
  return {
    id: c.meta.id,
    ...(c.untouched && { untouched: true }),
    name: c.meta.name,
    type: c.meta.type as ConstantType,
    currency: c.meta.format.currency,
    percent: !!c.meta.format.percent,
    value: raw === null ? "" : editText(c.meta, raw),
    display: raw === null ? "" : formatValue(c.meta, raw),
    memo: c.memo,
    usedBy: constantUsers(tables, c.meta.name).map(({ table, column, key }) => (key === "summaryFormula" ? msg.workbook.usedBySummary : msg.workbook.usedByColumn)(table.name, column.meta.name)),
  };
}

/** 名前が name の定数を使っている列（すべてのテーブル。計算列の数式か集計行の式で使う列。key はどちらの式か） */
export function constantUsers(tables: readonly Table[], name: string): { table: Table; column: TableColumn; key: FormulaKey }[] {
  const out: { table: Table; column: TableColumn; key: FormulaKey }[] = [];
  for (const table of tables) {
    for (const column of table.columns) {
      for (const f of formulasOf(column.meta)) if (referencedConstants(f.source).includes(name)) out.push({ table, column, key: f.key });
    }
  }
  return out;
}

/** 定数と参照式をまとめて更新する。数式の検査が通らなければ元の状態に戻す。 */
export function updateConstantStep(
  constant: BookConstant,
  changes: ConstantChanges,
  constants: readonly BookConstant[],
  tables: readonly Table[],
  context: () => ParseContext,
): Step | null {
  const before = { meta: constant.meta, data: constant.data, memo: constant.memo, untouched: !!constant.untouched };
  const meta: ColumnMeta = { ...before.meta, format: { ...before.meta.format } };
  if (changes.name !== undefined) {
    const name = changes.name.trim();
    if (name === "") throw new EditError(msg.workbook.enterConstantName);
    if (/[\r\n]/.test(name)) throw new EditError(msg.workbook.constantNameNewline);
    if (constants.some((c) => c !== constant && c.meta.name === name)) throw new EditError(msg.workbook.duplicateConstant(name));
    meta.name = name;
  }
  if (changes.type !== undefined) {
    if (!CONSTANT_TYPES.includes(changes.type)) throw new EditError(msg.workbook.constantTypeNotAllowed);
    meta.type = changes.type;
  }
  if (changes.currency !== undefined) meta.format.currency = changes.currency;
  // % は見せ方だけ（値はそのまま）。数値の定数で使う
  if (changes.percent !== undefined) {
    if (changes.percent) meta.format.percent = true;
    else delete meta.format.percent;
  }
  let memo = before.memo;
  if (changes.memo !== undefined) {
    if (changes.memo.length > MAX_CONSTANT_MEMO) throw new EditError(msg.workbook.memoTooLong(MAX_CONSTANT_MEMO.toLocaleString("ja-JP")));
    memo = changes.memo;
  }
  // 値：入れた文字か、型を変えたなら今の値を新しい型で読み直す
  let data = before.data;
  const typeChanged = meta.type !== before.meta.type;
  if (changes.value !== undefined || typeChanged) {
    const text = changes.value ?? (before.data.isNull(0) ? "" : editText(before.meta, before.data.get(0)));
    data = createColumn(meta.type);
    data.ensureLength(1);
    if (text.trim() === "") data.set(0, null);
    else {
      const parsed = parseInput(meta, text, context());
      if (!parsed.ok) {
        throw new EditError(
          changes.value === undefined ? msg.workbook.constantValueMismatch(text, TYPE_LABELS[meta.type]) : parsed.message,
        );
      }
      data.set(0, parsed.value);
    }
  }
  if (before.untouched && meta.name === before.meta.name && !typeChanged && data.isNull(0)
    && meta.format.currency === before.meta.format.currency && !meta.format.percent && !memo) return null;
  // 名前を変えたら、使っている数式の中の名前も書き換える（すべてのテーブル）
  const rewritten: { column: TableColumn; before: ColumnMeta; after: ColumnMeta }[] = [];
  if (meta.name !== before.meta.name) {
    const users = new Set(constantUsers(tables, before.meta.name).map((u) => u.column));
    for (const column of users) {
      const next = rewriteFormulas(column.meta, (source) => renameConstantInFormula(source, before.meta.name, meta.name));
      if (next !== column.meta) rewritten.push({ column, before: column.meta, after: next });
    }
  }
  const after = { meta, data, memo, untouched: false };
  const apply = (state: typeof before, forward: boolean) => {
    constant.meta = state.meta;
    constant.data = state.data;
    constant.memo = state.memo;
    constant.untouched = state.untouched;
    for (const r of rewritten) restoreMeta(r.column, forward ? r.after : r.before);
  };
  apply(after, true);
  // 型・通貨を変えて、使っている数式が成り立たなくなるなら変えない
  if (typeChanged || meta.format.currency !== before.meta.format.currency) {
    const today = todayDays();
    for (const { table, column, key } of constantUsers(tables, meta.name)) {
      try {
        if (key === "formula") checkFormula(table, column, column.meta.formula!, today, constants, tables);
        else checkSummaryFormula(table, column.meta.summaryFormula!, today, constants, tables);
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        apply(before, false);
        const where = key === "formula" ? msg.workbook.whereFormula : msg.workbook.whereSummary;
        throw new EditError(msg.workbook.constantTypeUsed(meta.name, table.name, column.meta.name, where, TYPE_LABELS[meta.type], e.message));
      }
    }
  }
  return { bytes: swapBytes(before.data, data), undo: () => apply(before, false), redo: () => apply(after, true) };
}
