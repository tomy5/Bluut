// npm run bench -- workflows で操作ごとの経過時間とプロセスのメモリを記録する。
// 同じ入力で前後を比較する。RSS は前後の実測値であり、その処理だけの確保量ではない。
import { openAsBlob } from "node:fs";
import { expect, test } from "vitest";
import { tableFromClipboardHtml, tableToClipboard } from "../src/engine/io/clipboard/tableClipboard";
import { importCsv, previewCsv } from "../src/engine/io/csv/csvLoader";
import { writeCsv } from "../src/engine/io/csv/csvWriter";
import { writeXlsx } from "../src/engine/io/excel/xlsx";
import { readXlsx } from "../src/engine/io/excel/xlsxReader";
import { regionToTable } from "../src/engine/io/excel/sheetGrid";
import { packBook, writeFrogel, readFrogelInto } from "../src/engine/io/frogel/frogel";
import { defaultContext } from "../src/engine/types/values";
import { widestTexts } from "../src/engine/query/widest";
import { Workbook } from "../src/engine/workbook";
import { parseClipboard } from "../src/shared/tsv";

const rss = () => Math.round(process.memoryUsage.rss() / 1048576);
async function measure<T>(rows: number, name: string, run: () => T | Promise<T>) {
  const before = rss();
  const start = performance.now();
  const result = await run();
  const ms = Math.round(performance.now() - start);
  process.stdout.write([rows, name, ms + "ms", before + "→" + rss() + "MiB"].join(" ") + "\n");
  return result;
}

for (const rows of [100_000, 1_000_000]) {
  test("操作別の時間とメモリ " + rows, { timeout: 600_000 }, async ({ bench }) => {
    const blob = await openAsBlob("../site/samples/large/売上_" + rows / 10000 + "万行.csv");
    const ctx = defaultContext();
    const { columns } = await previewCsv(blob, ctx);
    const { table } = await measure(rows, "csv-read", () => importCsv(blob, columns, { id: "t1", name: "sales", ctx }));
    expect(table.rowCount).toBe(rows);
    const wb = new Workbook(defaultContext);
    wb.addTable(table);
    const group = process.env.BLUUT_PROFILE;
    if (!group || group === "width") {
      const samples = () => table.columns.map((c) => widestTexts(table, c));
      const first = await measure(rows, "width-first", samples);
      expect(await measure(rows, "width-repeat", samples)).toEqual(first);
    }
    if (!group || group === "clip") {
      const clip = await measure(rows, "table-copy", () => tableToClipboard(table));
      const restored = await measure(rows, "table-paste", () => tableFromClipboardHtml(clip.html));
      expect(restored?.table.rowCount).toBe(rows);
      expect(restored?.table.readRows(rows - 1, 1)).toEqual(table.readRows(rows - 1, 1));
      // セル範囲は両方の表で同じ200万セルを対象にする。
      const text = await measure(rows, "cells-copy", () => wb.copyCells("t1", { rowStart: 0, rowEnd: 100_000, colStart: 0, colEnd: 20 }));
      const values = parseClipboard(text);
      const dest = new Workbook(defaultContext);
      const id = dest.createTable();
      await measure(rows, "cells-paste", () => dest.pasteCells(id, 0, 0, values));
      expect(dest.table(id).rowCount).toBe(100_000);
      dest.undo();
      expect(dest.table(id).rowCount).toBe(1);
    }
    if (!group || group === "file") {
      await measure(rows, "csv-write", () => writeCsv(table));
      const { file } = await measure(rows, "excel-write", () => writeXlsx([table]));
      const count = await measure(rows, "excel-read", async () => {
        const grid = (await readXlsx(file)).sheets[0]!;
        return regionToTable(grid, grid.regions()[0]!, { id: "t1", ctx }).table.rowCount;
      });
      expect(count).toBe(rows);
    }
    if (!group || group === "save") {
      const file = await measure(rows, "save", () => writeFrogel(wb));
      const loaded = new Workbook(defaultContext);
      await measure(rows, "open", () => readFrogelInto(loaded, file));
      expect(loaded.tables[0]!.readRows(rows - 1, 1)).toEqual(table.readRows(rows - 1, 1));
      await measure(rows, "snapshot", async () => {
        const book = await packBook({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants }, wb.blobs);
        wb.addSnapshot("初回", book, "bench");
      });
    }
    await bench("1列の貼り付けと見出しの再判定", () => {
      const dest = new Workbook(defaultContext);
      const id = dest.createTable();
      const data = Array<string[]>(rows).fill(["123"]);
      data.unshift(["金額"]);
      dest.pasteCells(id, 0, 0, data);
      dest.promoteHeaders(id);
      expect(dest.table(id).columns[0]!.meta.type).toBe("number");
    }).run({ iterations: 3, warmupIterations: 1, time: 0, warmupTime: 0 });
  });
}
