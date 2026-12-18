// npm run bench -- endurance --execArgv=--expose-gc
// GC は操作時間の外で実行。プロセス全体の RSS と、JS ヒープ＋配列バッファを分けて記録する。
import { openAsBlob } from "node:fs";
import { expect, test } from "vitest";
import { recordPerformance, type Measurement } from "../scripts/performance";
import { createEngine } from "../src/engine/handler";
import type { EngineRequestBody } from "../src/shared/protocol";

const rows = 100_000;
const rounds = 12;
const once = { time: 0, iterations: 1, warmup: false };

function scenario() {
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
    recordPerformance(rows, "Node " + process.version + " · 耐久 " + (global.gc ? "GCあり" : "自然回収"), values);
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
