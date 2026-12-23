import { expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import type { FormulaTask } from "../../shared/protocol";
import { Workbook } from "../workbook";
import { evaluateTask } from "./parallelFormula";
import { errorAt } from "./recalc";

const n = 300_013;
function book() {
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  const table = testTable("t", "表", [
    [meta("a", "金額", "number"), Array.from({ length: n }, (_, i) => i)],
    [meta("b", "計", "number"), Array(n).fill(null)],
    [meta("c", "合算", "number"), Array(n).fill(null)],
  ]);
  wb.addTable(table);
  return { wb, table };
}

it("再計算は区間の端、依存列、元に戻す操作で逐次計算と一致する", async () => {
  const { wb, table } = book();
  let created = 0;
  let closed = 0;
  class LocalWorker {
    onmessage!: (event: { data: ReturnType<typeof evaluateTask> }) => void;
    postMessage(task: FormulaTask, transfer: ArrayBuffer[]) {
      const data = evaluateTask(structuredClone(task, { transfer }));
      queueMicrotask(() => this.onmessage({ data }));
    }
    terminate() { closed++; }
  }
  const workers = { concurrency: 3, createWorker: () => {
    created++;
    return new LocalWorker() as unknown as Worker;
  } };
  // 行の挿入を取り消した後も、欠番がない列は並列計算できる。
  wb.addRows("t", 1, 1);
  wb.undo();
  await wb.setFormula("t", "c", "[計] + 10", workers);
  await wb.setFormula("t", "b", "([金額] + 2) * 3 - 4 + 5", workers);
  expect(created).toBe(3);
  expect(closed).toBe(created);
  for (const i of [0, 75_007, 75_008, 150_016, n - 1]) {
    expect(table.columns[2]!.data.value(i)).toBe(i * 3 + 17);
    expect(table.columns[0]!.data.value(i)).toBe(i);
  }
  wb.undo();
  expect(table.columns[1]!.meta.formula).toBeUndefined();
  wb.redo();
  expect(table.columns[2]!.data.value(n - 1)).toBe((n - 1) * 3 + 17);
  await wb.setFormula("t", "b", "1 / [金額] + 1 + 2 + 3", workers);
  expect(errorAt(table.columns[1]!, 0)).toBeTruthy();
  expect(table.columns[1]!.data.value(1)).toBe(7);
  expect(closed).toBe(created);
});

it("子 Worker を作れないときも全行を計算できる", async () => {
  const { wb, table } = book();
  await wb.setFormula("t", "b", "[金額] + 1 + 2 + 3 + 4", {
    concurrency: 2, createWorker: () => { throw new Error("起動不可"); },
  });
  expect(table.columns[1]!.data.value(n - 1)).toBe(n + 9);
});
