// npm run bench -- endurance --execArgv=--expose-gc
// GC は操作時間の外で実行。プロセス全体の RSS と、JS ヒープ＋配列バッファを分けて記録する。
import { openAsBlob } from "node:fs";
import { expect, test } from "vitest";
import { recordPerformance, type Measurement } from "../tools/metrics/performance";
import { createColumn } from "../src/engine/store/column";
import { createEngine } from "../src/engine/handler";
import { meta, testTable } from "../tests/unit/engine/tableFixtures";
import type { EngineRequestBody } from "../src/shared/protocol";

const rows = 100_000;
const rounds = 12;
const once = { time: 0, iterations: 1, warmup: false };

function scenario(rowCount = rows) {
  const engine = createEngine();
  const values: Measurement[] = [];
  let id = 0;
  async function send(body: EngineRequestBody) {
    const message = await engine.handle({ ...body, id: ++id }, () => {});
    if (message.kind !== "result") throw new Error(message.kind === "error" ? message.error : message.kind);
    return message.result;
  }
  function memory(step: string) {
    global.gc?.();
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
    for (const [label, bytes] of [["RSS", rss], ["ヒープ＋配列", heapUsed + arrayBuffers]] as const) {
      const value = Math.round(bytes / 1048576 * 10) / 10;
      values.push({ name: step + " " + label, value, unit: "MiB" });
      console.log(step, label, value, "MiB");
    }
  }
  function elapsed(name: string, ms: number) {
    const value = Math.round(ms * 10) / 10;
    values.push({ name, value, unit: "ms" });
    console.log(name, value, "ms");
  }
  function save() {
    recordPerformance(rowCount, "Node " + process.version + " · 耐久 " + (global.gc ? "GCあり" : "自然回収"), values);
  }
  return { engine, send, memory, elapsed, save };
}

test("同じエンジンで10万行×20列のCSVと空のブックを5往復", { timeout: 120_000 }, async ({ bench }) => {
  const { engine, send, memory, elapsed, save } = scenario();
  const file = await openAsBlob("../../site/samples/large/売上_10万行.csv");
  await send({ type: "open" });
  await bench("CSV を開き、新規ブックに切り替える×5", async () => {
    let ms = 0;
    for (let i = 1; i <= 5; i++) {
      const start = performance.now();
      await send({ type: "openCsv", file, fileName: "売上.csv" });
      expect(engine.workbook.tables[0]!.rowCount).toBe(rows);
      await send({ type: "newBook" });
      ms += performance.now() - start;
      expect(engine.workbook.isBlank()).toBe(true);
      memory(i + "回目の切替後");
    }
    elapsed("CSV 読込・切替 5往復", ms);
  }).run(once);
  save();
});

test("行追加と取り消しで使用しない領域が積み上がらない", async ({ bench }) => {
  const { engine, memory, save } = scenario(1);
  const table = testTable("t", "明細", Array.from({ length: 20 }, (_, i) =>
    [meta("c" + i, "列" + i, "number"), [i]]));
  engine.workbook.loadTables([table]);
  await bench("5,000行追加と Undo を60回", () => {
    for (let i = 1; i <= 60; i++) {
      engine.workbook.addRows(table.id, 1, 5000);
      expect(table.rowCount).toBe(5001);
      engine.workbook.undo();
      expect(table.rowCount).toBe(1);
      expect(table.slotCount).toBe(1);
      if (i === 1 || i === 60) memory("行追加と取り消し " + i + "回後");
    }
  }).run(once);
  save();
});

test("10万行の同一列に貼付と一括置換を繰り返し、全操作を戻してやり直す", { timeout: 120_000 }, async ({ bench }) => {
  const { engine, send, memory, elapsed, save } = scenario();
  await send({ type: "openCsv", file: new Blob(["値\n", "100\n".repeat(rows)]), fileName: "履歴.csv" });
  const wb = engine.workbook;
  const table = wb.tables[0]!;
  expect(table.rowCount).toBe(rows);
  const check = (value: number) => {
    const data = table.columns[0]!.data;
    for (const r of [0, rows / 2, rows - 1]) expect(data.get(r)).toBe(value);
  };
  memory("編集前");
  await bench("連続貼付・置換と Undo / Redo", async () => {
    let paste = 0;
    let replace = 0;
    for (let i = 0; i < rounds; i++) {
      const input = String(101 + i * 2);
      const values = Array<string[]>(rows).fill([input]);
      const start = performance.now();
      const result = wb.pasteCells(table.id, 0, 0, values);
      paste += performance.now() - start;
      expect(result.applied).toBe(rows);
      const middle = performance.now();
      const replaced = await send({ type: "replaceAll", tableId: table.id,
        query: { query: input, regex: false, matchMode: "exact" }, replacement: String(102 + i * 2) });
      replace += performance.now() - middle;
      expect(replaced).toMatchObject({ ok: true, applied: rows, rejected: 0 });
    }
    elapsed("10万セル貼付 12回", paste);
    elapsed("10万セル置換 12回", replace);
    memory("履歴24件保持");
    check(124);
    const undo = performance.now();
    for (let i = rounds * 2; i > 0; i--) {
      wb.undo();
      check(100 + i - 1);
    }
    elapsed("Undo 24回", performance.now() - undo);
    const redo = performance.now();
    for (let i = 1; i <= rounds * 2; i++) {
      wb.redo();
      check(100 + i);
    }
    elapsed("Redo 24回", performance.now() - redo);
  }).run(once);
  save();
});

// BLUUT_STRESS=1 npm run bench -- endurance --execArgv=--expose-gc
const stress = test.skipIf(process.env.BLUUT_STRESS !== "1");

function p95(times: number[]) {
  return [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!;
}

stress("200万セルの既存範囲を3回上書きして Undo / Redo", { timeout: 120_000 }, async ({ bench }) => {
  const { engine, memory, elapsed, save } = scenario();
  const wb = engine.workbook;
  const id = wb.createTable();
  const input = (n: number) => Array<string[]>(rows).fill(Array.from({ length: 20 }, (_, col) => String(100 * n + col)));
  wb.pasteCells(id, 0, 0, input(1));
  const check = (n: number) => {
    const table = wb.table(id);
    expect(table.rowCount).toBe(rows);
    expect(table.columns).toHaveLength(20);
    for (const r of [0, rows / 2, rows - 1]) {
      expect(table.columns.map(c => c.data.get(r))).toEqual(Array.from({ length: 20 }, (_, col) => 100 * n + col));
    }
  };
  check(1);
  memory("200万セル編集前");
  await bench("20列への貼付履歴を3件保持", async () => {
    const paste: number[] = [], undo: number[] = [], redo: number[] = [];
    for (let n = 2; n <= 4; n++) {
      const data = input(n);
      const start = performance.now();
      const result = wb.pasteCells(id, 0, 0, data);
      paste.push(performance.now() - start);
      expect(result.applied).toBe(rows * 20);
      check(n);
    }
    memory("200万セル履歴3件保持");
    for (let n = 3; n >= 1; n--) {
      const start = performance.now();
      wb.undo();
      undo.push(performance.now() - start);
      check(n);
    }
    for (let n = 2; n <= 4; n++) {
      const start = performance.now();
      wb.redo();
      redo.push(performance.now() - start);
      check(n);
    }
    elapsed("200万セル貼付 p95（3回）", p95(paste));
    elapsed("200万セル Undo p95（3回）", p95(undo));
    elapsed("200万セル Redo p95（3回）", p95(redo));
  }).run(once);
  save();
});

stress("100万行×20列の CSV を連続して開き直す", { timeout: 180_000 }, async ({ bench }) => {
  const count = 1_000_000;
  const { engine, send, memory, elapsed, save } = scenario(count);
  const file = await openAsBlob("../../site/samples/large/売上_100万行.csv");
  await send({ type: "open" });
  await bench("100万行を3回読み込む", async () => {
    const times: number[] = [];
    for (let i = 1; i <= 3; i++) {
      const start = performance.now();
      const result = await send({ type: "openCsv", file, fileName: "売上" + i + ".csv" });
      times.push(performance.now() - start);
      expect(result).toMatchObject({ ok: true });
      expect(engine.workbook.tables[0]!.rowCount).toBe(count);
      memory("連続読込 " + i + "回目");
    }
    elapsed("連続読込 p95（3回）", p95(times));
    await send({ type: "newBook" });
    memory("新規ブックへの切替後");
  }).run(once);
  save();
});

stress("100テーブルの表示範囲を順に取得して別表の値が混じらない", async ({ bench }) => {
  const { engine, send, elapsed, save } = scenario(100);
  const tables = Array.from({ length: 100 }, (_, i) =>
    testTable("t" + i, "一覧" + i, [[meta("c1", "番号", "number"), Array(100).fill(i)]]));
  engine.workbook.loadTables(tables);
  await bench("100テーブルの先頭100行を順に取得", async () => {
    const times: number[] = [];
    for (let i = 0; i < tables.length; i++) {
      const start = performance.now();
      const result = await send({ type: "getRows", tableId: tables[i]!.id, start: 0, count: 100 });
      times.push(performance.now() - start);
      expect(result).toMatchObject({ columns: [Array(100).fill(String(i))] });
    }
    elapsed("100テーブル切替・表示行取得 p95（100回）", p95(times));
  }).run(once);
  save();
});

for (const lookup of [true, false]) {
  const label = lookup ? "4表の LOOKUP" : "100数式列";
  stress(label + " の再計算", { timeout: 120_000 }, async ({ bench }) => {
    const count = lookup ? rows : 10_000;
    const { engine, elapsed, memory, save } = scenario(count);
    const data = Array.from({ length: count }, (_, i) => i + 1);
    const table = testTable("t", "明細", [[meta("c1", "ID", "number"), data]]);
    const masters = Array.from({ length: lookup ? 4 : 0 }, (_, i) =>
      testTable("m" + i, "一覧" + i, [
        [meta("c1", "ID", "number"), data],
        [meta("c2", "値", "number"), data.map(n => n + i)],
      ]));
    const width = lookup ? masters.length : 100;
    for (let i = 0; i < width; i++) {
      const formula = lookup ? `LOOKUP([ID], 一覧${i}[ID], 一覧${i}[値])` : "[ID] + " + i;
      const result = createColumn("number");
      result.ensureLength(count);
      table.columns.push({ meta: meta("c" + (i + 2), "計算" + i, "number", { formula }), data: result });
    }
    engine.workbook.loadTables([table, ...masters]);
    await bench(label + " を20回再計算", async () => {
      const times: number[] = [];
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        engine.workbook.recalc();
        times.push(performance.now() - start);
        expect(table.columns.slice(1).map(c => c.data.get(count - 1))).toEqual(Array.from({ length: width }, (_, j) => count + j));
      }
      elapsed(label + " 再計算 p95（20回）", p95(times));
      memory(label + " 再計算後");
    }).run(once);
    save();
  });
}
