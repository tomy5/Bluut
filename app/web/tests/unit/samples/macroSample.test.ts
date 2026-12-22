import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readBluutInto, writeBluut } from "../../../src/engine/io/bluut/codec";
import { defaultContext } from "../../../src/engine/types/values";
import { Workbook } from "../../../src/engine/workbook";
import { bookDts, bluutDts, packageJson, tsconfigJson } from "../../../src/macro/bluutTypes";
import { buildMacroSampleBook, MACRO_SAMPLE_BOOK, MACRO_SAMPLE_DIR } from "../../../tools/samples/macroSample";

// マクロのサンプル（site/samples/macros/）の例のブックと型定義が、現行バージョンで開けて、今の API と合っているかを確かめる。
// WRITE_SAMPLES=1 のとき（npm run samples）は、tools/samples/macroSample.ts から作り直して書き出す。
// マクロが思ったとおりに動くかは tests/unit/macro/macro-cli.test.ts で確かめる

const dir = fileURLToPath(new URL(`../../../../../site/samples/${MACRO_SAMPLE_DIR}/`, import.meta.url));

/** 例のブックから作るファイル（ブック・型定義・設定） */
const generated = (wb: Workbook): Record<string, string> => ({
  "bluut.d.ts": bluutDts(),
  "book.d.ts": bookDts(wb),
  "tsconfig.json": tsconfigJson(),
  "package.json": packageJson(),
});

const tableRows = (wb: Workbook) => wb.tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => [c.meta.name, c.meta.type]), rows: t.readRows(0, t.rowCount) }));

describe("マクロのサンプル", () => {
  it.runIf(process.env.WRITE_SAMPLES)("作り直して書き出す", async () => {
    const wb = buildMacroSampleBook();
    const blob = await writeBluut(wb, { now: new Date(2026, 11, 12, 9, 0, 0) });
    await writeFile(join(dir, MACRO_SAMPLE_BOOK), new Uint8Array(await blob.arrayBuffer()));
    for (const [name, content] of Object.entries(generated(wb))) await writeFile(join(dir, name), content);
  });

  it("例のブックは現行バージョンで開けて、作成時のデータが保たれる", async () => {
    const opened = new Workbook(defaultContext);
    await readBluutInto(opened, new Blob([await readFile(join(dir, MACRO_SAMPLE_BOOK))]));
    opened.recalc();
    expect(tableRows(opened)).toEqual(tableRows(buildMacroSampleBook()));
  });

  it("型定義と設定のファイルは、今のブックと API から作ったものと同じ", async () => {
    for (const [name, content] of Object.entries(generated(buildMacroSampleBook()))) {
      expect(await readFile(join(dir, name), "utf-8"), name).toBe(content);
    }
  });
});
