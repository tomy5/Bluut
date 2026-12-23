import { expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { Workbook } from "../workbook";

function setup() {
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  const table = testTable("t1", "例", [
    [meta("c1", "数", "number"), [1, 2]],
    [meta("c2", "名称", "text"), ["甲", "乙"]],
  ]);
  wb.tables.push(table);
  return { wb, table };
}

it("行の挿入と取り消しを繰り返しても、内部行数と列の配列容量が増え続けない", () => {
  const { wb, table } = setup();
  wb.addRows("t1", 1, 5000);
  const capacity = table.estimatedBytes;
  wb.undo();
  for (let i = 0; i < 10; i++) {
    wb.addRows("t1", 1, 5000);
    wb.undo();
  }
  expect(table.slotCount).toBe(2);
  expect(table.estimatedBytes).toBeLessThanOrEqual(capacity);
  wb.redo();
  expect(table.slotCount).toBe(5002);
  expect(table.readRows(5000, 2)).toEqual([["", "2"], ["", "乙"]]);
});

it("削除した行の領域は確保し、貼り付けた行の領域を再利用してもやり直しで値が戻る", () => {
  const { wb, table } = setup();
  wb.deleteRows("t1", 0, 1);
  wb.pasteCells("t1", 1, 0, [["3", "丙", "100"], ["4", "", "200"]]);
  const pasted = table.readRows(0, 3);
  wb.undo();
  expect(table.slotCount).toBe(2);
  expect(() => wb.setCell("t1", 1, "c1", "不正")).toThrow();
  wb.undo();
  expect(table.readRows(0, 2)).toEqual([["1", "2"], ["甲", "乙"]]);
  wb.redo();
  wb.redo();
  expect(table.readRows(0, 3)).toEqual(pasted);
  wb.undo();
  wb.addRows("t1", 1, 2);
  expect(table.readRows(0, 3)).toEqual([["2", "", ""], ["乙", "", ""]]);
});
