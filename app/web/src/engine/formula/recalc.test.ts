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
