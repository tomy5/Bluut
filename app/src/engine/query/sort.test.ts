import { expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/table";
import { sortOrder } from "./sort";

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
