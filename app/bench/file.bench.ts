import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { packBook, readFrogelInto, writeFrogel } from "../src/engine/io/frogel/frogel";
import { writeXlsx } from "../src/engine/io/excel/xlsx";
import { importCsv, previewCsv } from "../src/engine/io/csv/csvLoader";
import { writeCsv } from "../src/engine/io/csv/csvWriter";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";

// 100万行×20列の専用ファイル（.bluut）の書き出しと読み込み、CSV・Excel 形式の書き出し（エンジン側だけ。画面を含む時間は bench:browser）
const FILE = "../site/samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("専用ファイル（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const file = await writeFrogel(wb);
  process.stdout.write(`\n.bluut の大きさ：${(file.size / 1024 / 1024).toFixed(1)}MB（CSV は ${(blob.size / 1024 / 1024).toFixed(1)}MB）\n`);

  await bench("ファイルに保存（ZIP を作る）", async () => {
    await writeFrogel(wb);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  const cache = new Map<string, import("../src/engine/io/zip").PackedBlob>();
  const amount = table.columns.find((c) => c.meta.name === "金額")!;
  let amountValue = 10000;
  await bench("金額を1セル編集して再保存", async () => {
    wb.setCell("t1", 0, amount.meta.id, String(++amountValue));
    await writeFrogel(wb, { cache });
    wb.undo();
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  await bench("ファイルから開く", async () => {
    await readFrogelInto(new Workbook(defaultContext), file);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  const csv = await writeCsv(table);
  process.stdout.write(`\n書き出した CSV の大きさ：${(csv.size / 1024 / 1024).toFixed(1)}MB\n`);
  await bench("CSV に書き出す", async () => {
    await writeCsv(table);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

});

// 履歴の時点（ディスカッション #107）：時点ごとに1つの列の値を1つ変えて、10件残す（変わった列だけが増える）
test.skipIf(!existsSync(FILE))("履歴を10件残した専用ファイル（100万行×20列）", { timeout: 600_000 }, async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const plain = await writeFrogel(wb);
  const keep = async (i: number) => {
    const book = await packBook({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants }, wb.blobs);
    wb.addSnapshot(`時点${i}`, book, "bench");
  };
  const started = performance.now();
  await keep(0);
  process.stdout.write(`\n1件目を残す時間：${((performance.now() - started) / 1000).toFixed(2)}秒\n`);
  for (let i = 1; i < 10; i++) {
    const column = wb.table("t1").columns[i % wb.table("t1").columns.length]!;
    wb.setCell("t1", 0, column.meta.id, wb.table("t1").readRows(1, 1)[i % wb.table("t1").columns.length]![0]!, false);
    const t0 = performance.now();
    await keep(i);
    if (i === 9) process.stdout.write(`10件目を残す時間：${((performance.now() - t0) / 1000).toFixed(2)}秒\n`);
  }
  const file = await writeFrogel(wb);
  process.stdout.write(`.bluut の大きさ：履歴なし ${(plain.size / 1024 / 1024).toFixed(1)}MB、履歴10件 ${(file.size / 1024 / 1024).toFixed(1)}MB（履歴がメモリに持つ中身 ${(wb.info().snapshotBytes / 1024 / 1024).toFixed(1)}MB）\n`);

  await bench("履歴10件：ファイルに保存", async () => {
    await writeFrogel(wb);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  await bench("履歴10件：ファイルから開く", async () => {
    await readFrogelInto(new Workbook(defaultContext), file);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
});

test.skipIf(!existsSync(FILE))("Excel 形式（100万行×20列）", { timeout: 300_000 }, async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const xlsx = await writeXlsx([table]);
  process.stdout.write(`\n書き出した xlsx の大きさ：${(xlsx.file.size / 1024 / 1024).toFixed(1)}MB\n`);
  await bench("Excel 形式に書き出す", async () => {
    await writeXlsx([table]);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
});
