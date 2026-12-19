import { test } from "vitest";
import { Workbook } from "../src/engine/workbook";
import { defaultContext } from "../src/engine/types/values";
import { meta, testTable } from "../tests/unit/engine/tableFixtures";

test("既存の列への貼り付けと取り消し（5万行×4列）", async ({ bench }) => {
  const wb = new Workbook(defaultContext);
  const count = 50_000;
  const empty = () => Array<null>(count).fill(null);
  wb.addTable(testTable("t1", "売上", [
    [meta("c1", "コード", "text"), empty()],
    [meta("c2", "日付", "date"), empty()],
    [meta("c3", "数量", "number"), empty()],
    [meta("c4", "単価", "number"), empty()],
  ]));
  for (const kind of ["混在", "連続", "型違い"]) {
    const values = Array.from({ length: count }, (_, i) => [
      String(i), "2026-12-01", kind === "連続" ? "1" : String(i % 30), kind === "型違い" ? "未定" : String(500 + Math.floor(i / 100)),
    ]);
    await bench(kind, () => {
      wb.pasteCells("t1", 0, 0, values);
      wb.undo();
    }).run({ time: 0, iterations: 7, warmup: true, warmupTime: 0, warmupIterations: 2 });
  }
});
