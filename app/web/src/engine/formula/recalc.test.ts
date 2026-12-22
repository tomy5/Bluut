import { columnSummary } from "../query/summary";
import { predicateFor } from "../query/filter";
import { errorAt, recalcTable } from "./recalc";
import { expect, it, vi } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { Workbook } from "../workbook";
import { compileFunctions } from "./custom";

function book() {
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  const table = testTable("t", "表", [
    [meta("x", "入力", "number"), [1, 2, 3]],
    [meta("y", "別", "number"), [10, 20, 30]],
    [meta("z", "計", "number"), [null, null, null]],
  ]);
  wb.addTable(table);
  return { wb, table };
}

it("ユーザー定義関数は参照行のみ、定義を変更したときは全行を再計算する", async () => {
  const { wb, table } = book();
  const install = async (factor: number) => {
    const functions = "function SCALE(x: number): number { return x * " + factor + "; }";
    const defs = await compileFunctions(functions);
    const run = vi.spyOn(defs.get("SCALE")!, "evaluate");
    wb.setScripts({ functions, macros: [] }, defs);
    return run;
  };
  const run = await install(2);
  wb.setFormula("t", "z", "SCALE([入力])");
  run.mockClear();
  wb.setCell("t", 0, "y", "12");
  expect(run).not.toHaveBeenCalled();
  wb.setCell("t", 1, "x", "4");
  expect(run).toHaveBeenCalledTimes(1);
  const values = () => [0, 1, 2].map(i => table.columns[2]!.data.value(i));
  expect(values()).toEqual([2, 8, 6]);
  await install(3);
  expect(values()).toEqual([3, 12, 9]);
  wb.undo();
  expect(values()).toEqual([2, 8, 6]);
  wb.setFormula("t", "z", "SCALE(SUM([入力]))");
  wb.setCell("t", 0, "x", "2");
  expect(values()).toEqual([18, 18, 18]);
  wb.setFormula("t", "z", "SCALE(LOOKUP([入力], 表[入力], 表[別]))");
  wb.setCell("t", 0, "y", "15");
  expect(values()).toEqual([30, 40, 60]);
  wb.setFormula("t", "z", "SCALE([入力]) + (TODAY() - TODAY())");
  run.mockClear();
  wb.setCell("t", 2, "y", "31");
  expect(run).toHaveBeenCalledTimes(3);
});

it("エラーの追加・理由の変化・解消と取り消しでも、表示・絞り込み・集計が全行計算と一致する", () => {
  const { wb, table } = book();
  wb.setFormula("t", "z", "1 / SQRT([入力])");
  wb.updateColumn("t", "z", { summary: "sum" });
  const result = table.columns[2]!;
  const matches = predicateFor(result, { kind: "formulaErrors" }, { currentYear: 2026 });
  const snapshot = () => ({
    count: result.errors?.count ?? 0,
    values: [0, 1, 2].map(i => result.data.value(i)),
    messages: table.errorMessages(0, 3),
    filtered: [0, 1, 2].filter(matches),
    sum: columnSummary(table, result, 3),
  });
  const check = (rows: number[]) => {
    const partial = snapshot();
    expect(partial.filtered).toEqual(rows);
    expect(partial.count).toBe(rows.length);
    const full = wb.macroCopy().tables[0]!;
    const c = full.columns[2]!;
    expect(partial.messages).toEqual(full.errorMessages(0, 3));
    expect(partial.values).toEqual([0, 1, 2].map(i => c.data.value(i)));
    expect(partial.sum).toEqual(columnSummary(full, c, 3));
  };
  wb.setCell("t", 0, "x", "0");
  check([0]);
  const read = vi.spyOn(table.columns[0]!.data, "get");
  wb.setCell("t", 1, "x", "0");
  expect(read.mock.calls.every(([slot]) => slot === 1)).toBe(true);
  read.mockRestore();
  check([0, 1]);
  const first = errorAt(result, 0);
  wb.setCell("t", 0, "x", "-1");
  expect(errorAt(result, 0)).not.toBe(first);
  expect(errorAt(result, 1)).toBe(first);
  check([0, 1]);
  wb.setCell("t", 1, "x", "4");
  check([0]);
  wb.setCell("t", 0, "x", "9");
  check([]);
  wb.undo(); check([0]);
  wb.undo(); check([0, 1]);
  wb.undo(); check([0, 1]);
  expect(errorAt(result, 0)).toBe(first);
  wb.redo(); check([0, 1]);
  wb.redo(); check([0]);
  wb.redo(); check([]);
});

it("逆順に並ぶ計算列を参照先から評価し、循環があっても独立した列は計算する", () => {
  const { table } = book();
  const [x, y, z] = table.columns;
  x!.meta.formula = "[別]+1";
  y!.meta.formula = "[計]+1";
  z!.meta.formula = "4";
  recalcTable(table, 0);
  expect(table.columns.map(c => c.data.get(0))).toEqual([6, 5, 4]);
  y!.meta.formula = "[入力]+1";
  z!.meta.formula = "7";
  recalcTable(table, 0);
  expect(errorAt(x!, 0)).toContain("別");
  expect(errorAt(y!, 0)).toContain("入力");
  expect(z!.data.get(0)).toBe(7);
});
