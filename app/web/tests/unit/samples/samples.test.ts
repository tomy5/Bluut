import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { importCsv, previewCsv } from "../../../src/engine/io/csv/csvLoader";
import { defaultContext } from "../../../src/engine/types/values";

// 手で試すためのサンプル（site/samples/csv/）の CSV。Excel でダブルクリックして開いても文字化けしないよう、UTF-8 のものは先頭に BOM を付ける。
// BOM を付けないのは、Shift_JIS（05）・BOM なしを試すもの（06）だけ

const dir = fileURLToPath(new URL("../../../../../site/samples/csv/", import.meta.url));
const WITHOUT_BOM = ["05_ShiftJIS_Excel書き出し.csv", "06_UTF8_BOMなし.csv"];
const files = readdirSync(dir).filter((f) => f.endsWith(".csv"));
const hasBom = (bytes: Uint8Array) => bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

describe("サンプルの CSV", () => {
  it.each(files.filter((f) => !WITHOUT_BOM.includes(f)))("%s は先頭に BOM がある", (f) => {
    expect(hasBom(readFileSync(dir + f))).toBe(true);
  });

  it.each(WITHOUT_BOM)("%s には BOM がない", (f) => {
    expect(hasBom(readFileSync(dir + f))).toBe(false);
  });

  it("長い識別番号や日付に見える商品コードの表記を保つ", async () => {
    const { columns } = await previewCsv(new Blob([readFileSync(dir + "04_コードと数値の見分け.csv")]), defaultContext());
    expect(columns.find((c) => c.name === "識別番号")).toMatchObject({
      type: "text", samples: ["123456789012345671", "123456789012345672", "123456789012345673"],
    });
    expect(columns.find((c) => c.name === "商品コード")).toMatchObject({ type: "text", samples: ["1-2", "3/4", "12-6"] });
  });

  it.each([
    ["22_問い合わせ対応.csv", "担当", "時間（分）", "佐藤"],
    ["23_English_inquiries.csv", "Owner", "Minutes", "Alice"],
  ] as const)("%s：動画の9件を読み込み、最初の担当者の3件が時給3,600で合計3,900になる", async (file, owner, minutes, first) => {
    const blob = new Blob([readFileSync(dir + file)]);
    const ctx = defaultContext();
    const { columns, rowsScanned } = await previewCsv(blob, ctx);
    expect(rowsScanned).toBe(9);
    expect(columns).toHaveLength(6);
    expect(columns[1]!.name).toBe(owner);
    expect(columns[3]).toMatchObject({ name: minutes, type: "number" });

    const { table, failures } = await importCsv(blob, columns, { id: "demo", name: file, ctx });
    expect(failures).toEqual([]);
    const data = table.readRows(0, table.rowCount);
    const owners = data[1]!;
    expect(owners.slice(0, 3)).toEqual([first, first, first]);
    const times = data[3]!.filter((_, i) => owners[i] === first).map(Number);
    expect(times).toEqual([15, 40, 10]);
    expect(times.reduce((sum, time) => sum + time / 60 * 3600, 0)).toBe(3900);
  });

  it("大きいサンプル（10万行・100万行。git に入れずスクリプトで作る）にも BOM がある", () => {
    const temp = mkdtempSync(join(tmpdir(), "bluut-"));
    try {
      const out = join(temp, "small.csv");
      execFileSync(process.execPath, [fileURLToPath(new URL("../../../tools/samples/gen-csv.ts", import.meta.url)), "3", out]);
      expect(hasBom(readFileSync(out))).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it.each(["01_売上_基本.csv", "06_UTF8_BOMなし.csv"])("%s：BOM があってもなくても、1列目の名前に BOM が混ざらない", async (f) => {
    const preview = await previewCsv(new Blob([readFileSync(dir + f)]), defaultContext());
    expect(preview.encoding).toBe("UTF-8");
    expect(preview.columns[0]!.name).toBe(f.startsWith("01") ? "日付" : "名前");
  });
});
