import { describe, expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { isGroupSpec, type GroupKind, type GroupSpec } from "../../shared/group";
import { checkSummaryFormula } from "../formula/recalc";
import { writeCsv } from "../io/csv/csvWriter";
import { writeXlsx } from "../io/excel/xlsx";
import { ZipReader } from "../io/zip";
import { defaultContext } from "../types/values";
import { conditionFromCell, predicateFor } from "./filter";
import { columnSummary, selectionSummary } from "./summary";
import { groupDetails, groupTable } from "./group";

function spec(...kinds: GroupKind[]): GroupSpec {
  return { sourceId: "t1", keys: ["c1"], metrics: kinds.map(kind => ({ kind, columnId: kind === "rows" ? "" : "c2", name: kind })) };
}

describe("集計の精度", () => {
  it.each([
    { value: 1234.56, sum: 1_234_560_000, digits: 2 },
    { value: 0.1, sum: 100_000, digits: 1 },
  ])("$value を100万行集計しても数式・集計行・選択範囲・集計表が一致する", ({ value, sum, digits }) => {
    const rows = 1_000_000;
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "number"), Array<number>(rows).fill(1)],
      [meta("c2", "金額", "number"), Array<number>(rows).fill(value)],
    ]);
    const column = source.columns[1]!;
    const selection = selectionSummary(source, column, 0, rows);
    const { table } = groupTable(source, spec("sum", "average"), "t2", "結果");
    for (const [kind, expected, index] of [["sum", sum, 1], ["average", value, 2]] as const) {
      const formula = checkSummaryFormula(source, kind.toUpperCase() + "([金額])", 0);
      const summary = columnSummary(source, { ...column, meta: { ...column.meta, summary: kind } }, rows);
      expect(formula.evaluate(0)).toBe(expected);
      expect(table.columns[index]!.data.value(0)).toBe(expected);
      expect(summary?.text).toBe(expected.toFixed(digits));
      expect(selection[kind]).toBe(expected.toFixed(digits));
    }
  });

  it.each([
    { values: [1e15, 1, -1e15], expected: 1 },
    { values: [1e12, 0.0001, -1e12], expected: 0.0001 },
    { values: [0.1, 0.2, -0.3, 0], expected: 0 },
  ])("正負を相殺しても値と演算誤差を区別する（合計 $expected）", ({ values, expected }) => {
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "number"), Array<number>(values.length).fill(1)],
      [meta("c2", "金額", "number"), values],
    ]);
    expect(checkSummaryFormula(source, "SUM([金額])", 0).evaluate(0)).toBe(expected);
    expect(groupTable(source, spec("sum"), "t2", "結果").table.columns[1]!.data.value(0)).toBe(expected);
  });

  it("正負の大きな通貨の間にある小額を合計・平均に反映する", () => {
    const values = [1e12, ...Array<number>(9998).fill(0.01), -1e12];
    const amount = meta("c2", "金額", "currency");
    amount.format.currency = "USD";
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "number"), Array<number>(values.length).fill(1)],
      [amount, values],
    ]);
    const column = source.columns[1]!;
    const { table } = groupTable(source, spec("sum", "average"), "t2", "結果");
    expect(table.columns[1]!.data.value(0)).toBe(99.98);
    expect(table.columns[2]!.data.value(0)).toBe(0.009998);
    expect(checkSummaryFormula(source, "SUM([金額])", 0).evaluate(0)).toBe(99.98);
    expect(checkSummaryFormula(source, "AVERAGE([金額])", 0).evaluate(0)).toBe(0.009998);
    expect(selectionSummary(source, column, 0, values.length)).toMatchObject({ sum: "$99.98", average: "$0.01" });
    expect(columnSummary(source, { ...column, meta: { ...amount, summary: "sum" } }, values.length)?.text).toBe("$99.98");
  });

  it("集計表の小数を絞り込み・CSV・Excel に渡す前に丸める", async () => {
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "text"), ["A", "A"]],
      [meta("c2", "金額", "number"), [0.1, 0.2]],
    ]);
    const { table } = groupTable(source, spec("sum", "average", "median"), "t2", "結果");
    expect(table.columns.slice(1).map(c => c.data.value(0))).toEqual([0.3, 0.15, 0.15]);
    const sum = table.columns[1]!;
    const ctx = defaultContext();
    expect(predicateFor(sum, { kind: "range", min: "0.3", max: "0.3" }, ctx)(0)).toBe(true);
    const csv = await writeCsv(table);
    expect((await csv.text()).trim().split("\n").at(-1)).toBe("A,0.3,0.15,0.15");
    const zip = await ZipReader.open((await writeXlsx([table])).file);
    const xml = new TextDecoder().decode(await zip.read("xl/worksheets/sheet1.xml"));
    expect(xml).toContain("<v>0.3</v>");
    expect(xml.match(/<v>0\.15<\/v>/g)).toHaveLength(2);
    expect(predicateFor(sum, conditionFromCell(table, sum, 0), ctx)(0)).toBe(true);
  });
});

describe("集計表", () => {
  it("空キーとゼロを区別し、空の金額を含む行も件数に含める", () => {
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "number"), [1, null, 1, 0, 1, 1]],
      [meta("c2", "金額", "currency", { formula: "1" }), [1, 2, 5, null, 1, null]],
    ]);
    const { table } = groupTable(source, spec("rows", "sum", "average", "min", "max", "median", "count", "empty", "distinct"), "t2", "結果");
    expect(table.readOnly).toBe(true);
    expect(table.columns[2]!.meta.type).toBe("currency");
    expect(table.columns[2]!.meta.formula).toBeUndefined();
    const row = (i: number) => table.columns.map(c => c.data.value(i));
    expect(row(0)).toEqual([1, 4, 7, 2.33333333333333, 1, 5, 1, 3, 1, 2]);
    expect(row(1)).toEqual([null, 1, 2, 2, 2, 2, 2, 1, 0, 1]);
    expect(row(2)).toEqual([0, 1, 0, null, null, null, null, 0, 1, 0]);
  });

  it("表示順で選択肢を集計し、エラー行は対象列で重なっても1回だけ除く", () => {
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "choice", { options: [{ id: 1, label: "A", color: "blue" }, { id: 2, label: "B", color: "green" }] }), [1, 2, 1, 2, null]],
      [meta("c2", "金額", "number"), [3, 4, 5, 6, null]],
    ]);
    source.order.set([3, 1, 2, 0, 4]);
    source.setFilter([{ columnId: "c2", condition: { kind: "notEmpty" } }], Uint8Array.of(1, 0, 1, 1, 1));
    for (const c of source.columns) c.errors = { at: Uint32Array.of(0, 0, 0, 0, 1), count: 1, messages: ["E"], ids: new Map([["E", 1]]), uses: [1], free: [] };
    const { table, errors } = groupTable(source, spec("rows", "sum"), "t2", "結果");
    expect(errors).toBe(1);
    expect(table.readRows(0, 5)).toEqual([["B", "A"], ["1", "2"], ["6", "8"]]);
    table.group = spec("rows", "sum");
    table.setFilter([{ columnId: "c1", condition: { kind: "notEmpty" } }], Uint8Array.of(0, 1));
    expect(groupDetails(source, table, 0, 0)).toMatchObject({ ok: true, rows: [
      { number: 3, values: ["A", "5"] }, { number: 4, values: ["A", "3"] },
    ], next: null });
    expect(source.viewCount()).toBe(4);
    expect(table.groupStale).toBe(false);
  });

  it("複合キーは区切り文字を含む組み合わせを分け、日付中央値は前の日に寄せる", () => {
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "text"), ["A,B", "A", "A,B"]],
      [meta("c2", "日付", "date"), [11, 23, 14]],
      [meta("c3", "担当", "text"), ["C", "B,C", "C"]],
    ]);
    const { table } = groupTable(source, { ...spec("median"), keys: ["c1", "c3"] }, "t2", "結果");
    table.group = { ...spec("median"), keys: ["c1", "c3"] };
    expect(groupDetails(source, table, 0, 0)).toMatchObject({ rows: [{ number: 1 }, { number: 3 }] });
    expect(table.rowCount).toBe(2);
    expect(table.columns[2]!.data.value(0)).toBe(12);
    expect(table.columns[2]!.data.value(1)).toBe(23);
  });

  it("プレビューの上限を超えても総件数と先頭グループの最終行まで集計する", () => {
    const source = testTable("t1", "売上", [
      [meta("c1", "支店", "text"), ["A", "B", "C", "D", "E", "F", "E"]],
      [meta("c2", "金額", "number"), [1, 2, 3, 4, 5000, 6, 100]],
    ]);
    const preview = groupTable(source, spec("sum"), "", "集計", 5);
    expect(preview.count).toBe(6);
    expect(preview.table.rowCount).toBe(5);
    expect(preview.table.readRows(4, 1)).toEqual([["E"], ["5,100"]]);
  });

  it("条件の重複や対象外の演算を拒否する", () => {
    const source = testTable("t1", "売上", [[meta("c1", "支店", "text"), ["A"]], [meta("c2", "担当", "text"), ["B"]]]);
    expect(isGroupSpec(spec("count", "count"))).toBe(false);
    expect(isGroupSpec({ ...spec("rows"), keys: ["c1", "c1"] })).toBe(false);
    expect(() => groupTable(source, spec("sum"), "t2", "結果")).toThrow();
  });
});
