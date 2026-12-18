import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csv/csvLoader";
import { TextColumn } from "../src/engine/store/column";
import { checkColumn, checkTable, visibleSlots } from "../src/engine/query/dataCheck";
import { defaultContext } from "../src/engine/types/values";

// 100万行×20列での健康診断（ディスカッション #81）。表全体と、型ごとの1列の時間を測る。
// 窓を開いたときだけ数えるので、目標の表に載っている操作ではない。並べ替えと同じ 500ms を目安に見る（エンジン側だけの時間）
const FILE = "../../site/samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };
const control = { shouldStop: () => false, pause: () => Promise.resolve() };

test.skipIf(!existsSync(FILE))("健康診断（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const column = (name: string) => table.columns.find((c) => c.meta.name === name)!;
  const slots = visibleSlots(table);
  const encoding = (name: string) => {
    const data = column(name).data;
    return data instanceof TextColumn ? `テキスト・${data.encoding === "dict" ? "辞書" : "辞書なし"}` : column(name).meta.type;
  };

  await bench("表全体（20列）", async () => {
    await checkTable(table, control);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  for (const name of ["支店", "メモ", "電話番号", "ID", "金額", "日付"]) {
    await bench(`1列：${name}（${encoding(name)}）`, () => {
      checkColumn(table, column(name), slots);
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
  }

  // 一時データの大きさの目安：1列を数える前後の、使っているメモリの増え方（GC の時期で揺れるので目安）
  for (const name of ["電話番号", "金額"]) {
    const before = process.memoryUsage();
    checkColumn(table, column(name), slots);
    const after = process.memoryUsage();
    const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
    console.log(`メモリの増え方：${name}　heap ${mb(after.heapUsed - before.heapUsed)}MB、arrayBuffers ${mb(after.arrayBuffers - before.arrayBuffers)}MB`);
  }
});
