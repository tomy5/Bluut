import { test } from "vitest";
import { createColumn } from "../src/engine/store/column";
import { Table } from "../src/engine/store/table";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";
import { meta } from "../tests/unit/engine/tableFixtures";

// ファイル圧縮やディスク書き込みを除き、保存前の空行判定・除外を測る。
for (const interval of [0, 100, 2]) {
  test(`保存時の空行整理（100万行×20列、空行${interval ? 100 / interval : 0}%）`, async ({ bench }) => {
    const table = new Table("t1", "売上");
    const rows = 1_000_000;
    for (let i = 1; i <= 20; i++) {
      const data = createColumn("number");
      for (let r = 0; r < rows; r++) data.push(interval !== 0 && r % interval === 0 ? null : r);
      table.columns.push({ meta: meta("c" + i, "金額" + i, "number"), data });
    }
    table.resetOrder(rows);
    const wb = new Workbook(defaultContext);
    wb.loadTables([table]);
    await bench("空行を除いた保存用の表を作る", () => {
      wb.tablesWithoutBlanks(true);
    }).run({ time: 0, iterations: 10, warmupTime: 0, warmupIterations: 3 });
  });
}
