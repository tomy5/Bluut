import { isClipboardCsv } from "../../shared/tsv";
import { readXlsx, SpreadsheetError, type ReadSheets } from "../io/excel/xlsxReader";
import { isCompoundFile, readXls } from "../io/excel/xlsReader";
import { errorsIn, mergesIn, regionToTable } from "../io/excel/sheetGrid";
import { XmlError } from "../io/excel/xml";
import { importNotices, type ImportNoticePart } from "../io/importNotices";
import { CsvLoadError, delimiterFromFileName, importCsv, previewCsv, tableNameFromFile, type DelimiterChoice } from "../io/csv/csvLoader";
import type { BookConstant } from "../store/constant";
import { tableFromClipboardHtml, tableToClipboard } from "../io/clipboard/tableClipboard";
import type { Table } from "../store/table";
import { defaultContext, fileContext } from "../types/values";
import type { WorkerGroup } from "../parallel";
import { msg } from "../../shared/i18n";
import type { EngineResult, EngineResultMap } from "../../shared/protocol";
import { FileFormatError, readBluutInto } from "../io/bluut/codec";
import { ZipError } from "../io/zip";
import { widestTexts } from "../query/widest";
import { EditError, Workbook } from "../workbook";
import { yieldToEvents } from "./control";

// 解析と中止の確認が済んでから、エンジンにブックの切り替えを任せる。
type Activate = (next: Workbook, fileName: string, calculated?: boolean) => EngineResultMap["open"];

/** 表・列の順に幅の候補だけを渡し、画面のフォントで測る。 */
function importWidthSamples(book: Workbook): string[][][] {
  return book.tables.map((table) => table.columns.map((column) => widestTexts(table, column)));
}

/**
 * CSV・TSV を新しいブックとして開く。型は先頭の行から推測し、確かめる画面は出さない。
 * 推測した型に合わない値が後ろの行にあれば、値を消さないよう、その列をテキストの列にして読み直し、知らせる
 */
export async function openCsv(
  activate: Activate,
  file: Blob,
  fileName: string,
  onProgress: (done: number, total: number) => void,
  truncateLongText = false,
  signal?: AbortSignal,
  { inferChoices = true, autoColors = true }: { inferChoices?: boolean; autoColors?: boolean } = {},
): Promise<EngineResult> {
  // .tsv はタブ区切り、.csv はカンマ区切り、.txt などは1行目から決める
  const delimiter = delimiterFromFileName(fileName);
  try {
    const loaded = await loadDelimited(file, tableNameFromFile(fileName), delimiter, onProgress, truncateLongText, "file", inferChoices, autoColors);
    if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
    const { table, notice } = loaded;
    const next = new Workbook(defaultContext);
    next.loadTables([table]);
    const widthSamples = importWidthSamples(next);
    if (signal) await yieldToEvents();
    signal?.throwIfAborted();
    return { ok: true, ...activate(next, fileName), widthSamples, notice };
  } catch (e) {
    if (!(e instanceof CsvLoadError)) throw e;
    return { ok: false, message: msg.handler.cantOpen(fileName, e.message) };
  }
}

/**
 * 区切り文字のテキストを、1行目を列名にしてテーブルにする。型は先頭の行から推測する。
 * 推測した型に合わない値が後ろの行にあれば、値を消さないよう、その列をテキストの列にして読み直し、知らせる（notice）
 */
async function loadDelimited(
  file: Blob,
  name: string,
  delimiter: DelimiterChoice,
  onProgress: (done: number, total: number) => void,
  truncateLongText = false,
  source: "file" | "clipboard",
  inferChoices: boolean,
  autoColors: boolean,
): Promise<{ table: Table; notice: string | null } | { needTruncate: string }> {
  const ctx = { ...fileContext(), autoColors };
  {
    const preview = await previewCsv(file, ctx, delimiter, source, inferChoices);
    const specs = preview.columns;
    const options = { id: "t1", name, ctx, delimiter, truncateLongText, onProgress };
    let { table, failures, rounded, tooLong } = await importCsv(file, specs, options);
    if (failures.length > 0) {
      const failed = new Set(failures.map((f) => f.columnName));
      ({ table, rounded, tooLong } = await importCsv(file, specs.map((spec, i) => (failed.has(preview.columns[i]!.name) ? { type: "text" } : spec)), options));
    }
    const yearless = preview.columns.filter((c) => c.yearless).map((c) => c.name);
    const failedNames = new Set(failures.map((f) => f.columnName));
    const assumedCurrency = preview.columns
      .filter((c) => c.assumedCurrency && !failedNames.has(c.name))
      .map((c) => ({ name: c.name, currency: c.format.currency }));
    const notices = importNotices([{ failures, rounded, tooLong, yearless, assumedCurrency }], truncateLongText);
    if ("needTruncate" in notices) return notices;
    const notice = notices.list.length > 0 ? notices.list.join(msg.handler.sentenceSeparator) : null;
    return { table, notice };
  }
}

/** Excel 形式（.xlsx・.xlsm・.xls）を新しいブックとして開く。シート（Excel の「テーブル」があればそれぞれ）を1つずつテーブルにする */
export async function openExcel(
  activate: Activate,
  file: Blob,
  fileName: string,
  onProgress: (done: number, total: number) => void,
  truncateLongText = false,
  signal?: AbortSignal,
  { inferChoices = true, autoColors = true }: { inferChoices?: boolean; autoColors?: boolean } = {},
): Promise<EngineResult> {
  const fail = (message: string): EngineResult => ({ ok: false, message: msg.handler.cantOpen(fileName, message) });
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    let read: ReadSheets;
    if (head[0] === 0x50 && head[1] === 0x4b) read = await readXlsx(file, onProgress);
    else if (isCompoundFile(head)) read = await readXls(file, onProgress);
    else return fail(msg.handler.notExcel);
    const ctx = { ...fileContext(), autoColors };
    const next = new Workbook(defaultContext);
    const parts: ImportNoticePart[] = [];
    const tables: Table[] = [];
    let formulas = 0;
    let uncalculated = 0;
    let errors = 0;
    let skippedErrorRows = 0;
    let merges = 0;
    const regions = read.sheets.flatMap((grid) => grid.regions().map((region) => ({ grid, region })));
    for (const grid of read.sheets) {
      if (grid.regions().length === 0) continue;
      formulas += grid.formulas;
      uncalculated += grid.uncalculated;
    }
    for (const { grid, region } of regions) {
      const { table, failures, rounded, tooLong, yearless, assumedCurrency, droppedCurrency, mixedUnits, errorRows } = regionToTable(grid, region, { id: next.newTableId(), ctx, truncateLongText, inferChoices });
      tables.push(table);
      errors += errorsIn(grid, region);
      skippedErrorRows += errorRows;
      merges += mergesIn(grid, region);
      parts.push({ failures, rounded, tooLong, yearless: yearless ?? [], assumedCurrency: assumedCurrency ?? [], droppedCurrency: droppedCurrency ?? [], mixedUnits: mixedUnits ?? [], ...(regions.length > 1 && { tableName: table.name }) });
    }
    if (tables.length === 0) return fail(msg.handler.noTableValues);
    const notices = importNotices(parts, truncateLongText);
    if ("needTruncate" in notices) return { ok: false, message: notices.needTruncate, needTruncate: true };
    next.loadTables(tables);
    const list = notices.list;
    const count = (n: number) => n.toLocaleString("ja-JP");
    if (formulas > 0) {
      list.push(
        msg.handler.formulaCells(count(formulas)) + (uncalculated > 0 ? msg.handler.uncalculated(count(uncalculated)) : ""),
      );
    }
    if (errors > 0) {
      list.push(msg.handler.errorCells(count(errors)) + (skippedErrorRows > 0 ? msg.handler.errorRows(count(skippedErrorRows)) : ""));
    }
    if (merges > 0) list.push(msg.handler.mergedCells(count(merges)));
    if (read.hiddenSheets > 0) list.push(msg.handler.hiddenSheets(count(read.hiddenSheets)));
    const notice = list.length > 0 ? list.join(msg.handler.sentenceSeparator) : null;
    const widthSamples = importWidthSamples(next);
    if (signal) await yieldToEvents();
    signal?.throwIfAborted();
    return { ok: true, ...activate(next, fileName), widthSamples, notice, font: read.font?.name ?? null };
  } catch (e) {
    if (e instanceof SpreadsheetError || e instanceof ZipError || e instanceof XmlError) return fail(e.message);
    throw e;
  }
}

/** テーブルをまるごとクリップボードの形にする */
export async function copyTable(wb: Workbook, tableId: string, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
  const table = wb.tables.find((t) => t.id === tableId);
  if (!table) return { ok: false, message: msg.handler.tableNotFound };
  try {
    const { text, html } = await tableToClipboard(table, wb.constants, onProgress);
    return { ok: true, text, html, rows: table.rowCount };
  } catch (e) {
    if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
    return { ok: false, message: e.message };
  }
}

/** クリップボードの内容をテーブルとして貼る（Bluut のテーブルならそのまま、ほかはタブ区切りの表として読む） */
export async function pasteTable(
  wb: Workbook,
  afterTableId: string | null, html: string, text: string, truncateLongText: boolean | undefined,
  onProgress: (done: number, total: number) => void, signal?: AbortSignal, inferChoices = false,
): Promise<EngineResult> {
  let notice: string | null = null;
  let source: Table | null;
  let constants: BookConstant[] = [];
  try {
    const copied = await tableFromClipboardHtml(html, onProgress);
    source = copied?.table ?? null;
    constants = copied?.constants ?? [];
  } catch (e) {
    if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
    return { ok: false, message: msg.handler.cantPaste(e.message) };
  }
  if (!source) {
    if (text.trim() === "") return { ok: false, message: msg.handler.nothingToPaste };
    try {
      const delimiter = isClipboardCsv(text.replace(/^\uFEFF/, "")) ? "," : "\t";
      const loaded = await loadDelimited(new Blob([text]), wb.newTableName(), delimiter, onProgress, truncateLongText, "clipboard", inferChoices, wb.autoColors);
      if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
      ({ table: source, notice } = loaded);
      // セルへの貼り付けと同様に、後から候補外の値も貼れるようにする。
      for (const { meta } of source.columns) {
        if (meta.choiceInference) meta.autoType = true;
      }
    } catch (e) {
      if (!(e instanceof CsvLoadError)) throw e;
      return { ok: false, message: msg.handler.cantPaste(e.message) };
    }
  }
  let pasted;
  try {
    if (signal) await yieldToEvents();
    signal?.throwIfAborted();
    pasted = wb.pasteTable(source, afterTableId, constants);
  } catch (e) {
    if (!(e instanceof EditError)) throw e;
    return { ok: false, message: e.message };
  }
  return { ok: true, tableId: pasted.tableId, workbook: wb.info(), notice: [notice, pasted.notice].filter((n) => n !== null).join(msg.handler.sentenceSeparator) || null };
}

/** 専用ファイルを新しいブックとして開く。開けなければ今のブックのまま、理由を返す */
export async function openFile(activate: Activate, workers: WorkerGroup | undefined, file: Blob, fileName: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<EngineResult> {
  const next = new Workbook(defaultContext);
  try {
    await readBluutInto(next, file, onProgress);
  } catch (e) {
    if (!(e instanceof FileFormatError)) throw e;
    return { ok: false, message: msg.handler.cantOpen(fileName, e.message) };
  }
  signal?.throwIfAborted();
  if (workers) await next.recalcParallel(workers);
  if (signal) await yieldToEvents();
  signal?.throwIfAborted();
  return { ok: true, ...activate(next, fileName, !!workers) };
}
