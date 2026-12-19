import { expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { sortRun } from "./sortRun";
import { sortOrder, sortOrderParallel } from "./sort";

it("負の整数を含む列を安定に並べ、昇順でも降順でも空は最後にする", () => {
  const table = testTable("t", "表", [
    [meta("a", "値", "number"), [-2, null, 1, -2, null, 0]],
    [meta("b", "副キー", "number"), [0.5, 1e12, 0, 1, -1e12, 0]],
  ]);
  const order = Uint32Array.of(4, 3, 2, 1, 0, 5);
  const first = table.columns[0]!;
  const asc = { ...first, direction: "asc" as const };
  expect([...sortOrder(order, 6, [asc])]).toEqual([3, 0, 5, 2, 4, 1]);
  expect([...sortOrder(order, 6, [{ ...first, direction: "desc" }])]).toEqual([2, 5, 3, 0, 4, 1]);
  expect([...sortOrder(order, 6, [asc, { ...table.columns[1]!, direction: "asc" }])]).toEqual([0, 3, 5, 2, 4, 1]);
});

it("基数ソートは負数、符号付きゼロ、最小の正数、同値、空を区別して安定に並べる", () => {
  const values = Float64Array.of(Infinity, -1.5, 0, -0, Number.MIN_VALUE, -Number.MAX_VALUE, 1.2, -1.5, Infinity);
  expect([...sortRun(values)]).toEqual([5, 1, 7, 2, 3, 4, 6, 0, 8]);
});

it("区間の境界をまたぐ同値と空を副キー順に保ち、起動失敗や不正な応答でも同じ結果を返す", async () => {
  const n = 250_003;
  const values = Array.from({ length: n }, (_, i) => i % 7 === 0 ? null : i % 23 - 10.5);
  const table = testTable("t", "表", [
    [meta("a", "値", "number"), values],
    [meta("b", "日", "date"), values.map((_, i) => i % 11)],
  ]);
  const order = Uint32Array.from({ length: n }, (_, i) => n - 1 - i);
  const keys = [{ ...table.columns[0]!, direction: "desc" as const }, { ...table.columns[1]!, direction: "asc" as const }];
  const expected = order.slice().sort((i, j) => (values[j] ?? -Infinity) - (values[i] ?? -Infinity) || i % 11 - j % 11);
  for (const concurrency of [2, 3]) {
    let terminated = 0;
    let sent = 0;
    let invalid = false;
    class FakeWorker {
      onmessage?: (event: { data: Uint32Array }) => void;
      terminate() { terminated++; }
      postMessage(data: Float64Array<ArrayBuffer>, transfer: ArrayBuffer[]) {
        sent++;
        const copy = structuredClone(data, { transfer });
        this.onmessage?.({ data: invalid ? new Uint32Array(copy.length) : sortRun(copy) });
      }
    }
    for (const mode of ["success", "failure", "invalid"]) {
      invalid = mode === "invalid";
      const createWorker = () => {
        if (mode === "failure") throw new Error("起動不可");
        return new FakeWorker() as unknown as Worker;
      };
      const actual = await sortOrderParallel(order, n, keys, { concurrency, createWorker });
      expect(actual.every((slot, i) => slot === expected[i])).toBe(true);
      expect(order[0]).toBe(n - 1);
    }
    expect(sent).toBe(2 * concurrency);
    expect(terminated).toBe(2 * concurrency);
  }
});
