import { isClipboardCsv } from "../../shared/tsv";
import { readXlsx, SpreadsheetError, type ReadSheets } from "../io/excel/xlsxReader";
import { isCompoundFile, readXls } from "../io/excel/xlsReader";
import { errorsIn, mergesIn, regionToTable } from "../io/excel/sheetGrid";
import { XmlError } from "../io/excel/xml";
import { importNotices, type ImportNoticePart } from "../io/importNotices";
import { CsvEncodingError, CsvLoadError, delimiterFromFileName, importCsv, previewCsv, tableNameFromFile, type DelimiterChoice } from "../io/csv/csvLoader";
import type { BookConstant } from "../store/constant";
import { tableFromClipboardHtml, tableToClipboard } from "../io/clipboard/tableClipboard";
import type { Table } from "../store/table";
import { defaultContext, fileContext } from "../types/values";
import type { WorkerGroup } from "../parallel";
import { msg } from "../../shared/i18n";
import type { CsvFileEncoding, EngineRequestBody, EngineResult, EngineResultMap } from "../../shared/protocol";
import { FileFormatError, readBluutInto } from "../io/bluut/codec";
import { ZipError } from "../io/zip";
import { widestTexts } from "../query/widest";
import { EditError, Workbook } from "../workbook";
import { combineImports } from "./combineImports";
import { yieldToEvents } from "./control";

// 解析と中止の確認が済んでから、エンジンにブックの切り替えを任せる。
type Activate = (next: Workbook, fileName: string, calculated?: boolean) => EngineResultMap["open"];

type Progress = (done: number, total: number) => void;
type LoadResult =
  | { ok: true; tables: Table[]; notice: string | null; inferredShiftJis?: boolean; font?: string | null }
  | { ok: false; message: string; needTruncate?: boolean; encodingError?: boolean };

/** 表・列の順に幅の候補だけを渡し、画面のフォントで測る。 */
function importWidthSamples(tables: Table[]): string[][][] {
  return tables.map((table) => table.columns.map((column) => widestTexts(table, column)));
}

export async function openTables(
  activate: Activate, request: Extract<EngineRequestBody, { type: "openCsv" | "openExcel" }>,
  onProgress: Progress, signal: AbortSignal | undefined, autoColors: boolean, keepBlankRows: boolean,
): Promise<EngineResult> {
  const next = new Workbook(defaultContext);
  next.keepBlankRows = keepBlankRows;
  const read = request.type === "openExcel" ? readExcel : readDelimited;
  const loaded = await read(next, request.file, request.fileName, onProgress, request.truncateLongText, request.inferChoices, autoColors, request.type === "openCsv" ? request.encoding : undefined);
  if (!loaded.ok) return loaded;
  next.loadTables(loaded.tables);
  const widthSamples = importWidthSamples(next.tables);
  if (signal) await yieldToEvents();
  signal?.throwIfAborted();
  const opened = { ok: true as const, ...activate(next, request.fileName), widthSamples, notice: loaded.notice, ...(loaded.inferredShiftJis && { inferredShiftJis: true }) };
  return request.type === "openExcel" ? { ...opened, font: loaded.font ?? null } : opened;
}

/** 全ファイルを読み終えるまで、元のブックの採番・表・履歴には触れない。 */
export async function importFiles(
  wb: Workbook, request: Extract<EngineRequestBody, { type: "importFiles" }>, onProgress: Progress, signal?: AbortSignal,
): Promise<EngineResultMap["importFiles"]> {
  const { files, afterTableId, inferChoices, truncateLongText } = request;
  if (!files.length) return { ok: false, message: msg.handler.noTableValues };
  const unsupported = files.find(f => !/\.(csv|tsv|txt|xls[xm]?)$/i.test(f.name));
  if (unsupported) return { ok: false, message: msg.app.cannotImport(unsupported.name) };
  const tables: Table[] = [];
  const fileNames: string[] = [];
  const notices: string[] = [];
  const truncations: string[] = [];
  const staging = new Workbook(defaultContext);
  staging.keepBlankRows = wb.keepBlankRows;
  staging.tables = wb.tables.slice();
  staging.nextTableId = wb.nextTableId;
  try {
    const after = afterTableId === null ? null : wb.table(afterTableId);
    wb.checkTableLimit(request.combine ? 1 : files.length);
    for (const [index, file] of files.entries()) {
      const read = /\.xls[xm]?$/i.test(file.name) ? readExcel : readDelimited;
      const loaded = await read(staging, file, file.name, onProgress, truncateLongText, inferChoices, wb.autoColors, request.encodings?.[index] ?? undefined);
      if (signal) await yieldToEvents();
      signal?.throwIfAborted();
      // 一括追加の前に対象ファイルだけ確認する。キャンセル時は追加済みの表を残さない。
      if (loaded.ok && loaded.inferredShiftJis) return { ok: false, encodingIndex: index, message: msg.io.inferredShiftJis };
      if (!loaded.ok) {
        if (loaded.encodingError) return { ...loaded, encodingIndex: index };
        if (!loaded.needTruncate) return loaded;
        truncations.push(`${file.name}: ${loaded.message}`);
        continue;
      }
      if (!request.combine) wb.checkTableLimit(tables.length + loaded.tables.length);
      else fileNames.push(...loaded.tables.map(() => file.name));
      tables.push(...loaded.tables);
      if (loaded.notice) notices.push(`${file.name}: ${loaded.notice}`);
    }
    if (truncations.length) return { ok: false, message: truncations.join("\n"), needTruncate: true };
    if (request.combine) {
      const result = await combineImports(tables, fileNames, wb.newTableName(), request.combine, onProgress, signal);
      if (!result.ok) return result;
      tables.length = 0;
      tables.push(result.table);
    }
    const widthSamples = importWidthSamples(tables);
    if (signal) await yieldToEvents();
    signal?.throwIfAborted();
    wb.nextTableId = staging.nextTableId;
    wb.addTables(tables, after);
    return { ok: true, workbook: wb.info(), tableIds: tables.map((t) => t.id), widthSamples, notice: notices.join("\n") || null };
  } catch (e) {
    if (!(e instanceof EditError)) throw e;
    return { ok: false, message: e.message };
  }
}

async function readDelimited(
  next: Workbook, file: Blob, fileName: string, onProgress: Progress, truncateLongText = false, inferChoices = true, autoColors = true, encoding?: CsvFileEncoding,
): Promise<LoadResult> {
  const delimiter = delimiterFromFileName(fileName);
  try {
    const loaded = await loadDelimited(file, tableNameFromFile(fileName), delimiter, onProgress, truncateLongText, "file", inferChoices, autoColors, next.newTableId(), encoding);
    if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
    return { ok: true, tables: [loaded.table], notice: loaded.notice, inferredShiftJis: loaded.inferredShiftJis };
  } catch (e) {
    if (!(e instanceof CsvLoadError)) throw e;
    return { ok: false, message: msg.handler.cantOpen(fileName, e.message), ...(e instanceof CsvEncodingError && { encodingError: true }) };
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
  id = "t1",
  encoding?: CsvFileEncoding,
): Promise<{ inferredShiftJis: boolean; table: Table; notice: string | null } | { needTruncate: string }> {
  const ctx = { ...fileContext(), autoColors };
  {
    const preview = await previewCsv(file, ctx, delimiter, source, inferChoices, encoding);
    const specs = preview.columns;
    const options = { id, name, ctx, delimiter, encoding, truncateLongText, onProgress };
    let imported = await importCsv(file, specs, options);
    const { failures } = imported;
    if (failures.length > 0) {
      const failed = new Set(failures.map((f) => f.columnName));
      imported = await importCsv(file, specs.map((spec, i) => (failed.has(preview.columns[i]!.name) ? { type: "text" } : spec)), options);
    }
    const { table, inferredShiftJis, ...changes } = imported;
    const yearless = preview.columns.filter((c) => c.yearless).map((c) => c.name);
    const failedNames = new Set(failures.map((f) => f.columnName));
    const assumedCurrency = preview.columns
      .filter((c) => c.assumedCurrency && !failedNames.has(c.name))
      .map((c) => ({ name: c.name, currency: c.format.currency }));
    const notices = importNotices([{ ...changes, failures, yearless, assumedCurrency }], truncateLongText);
    if ("needTruncate" in notices) return notices;
    const notice = notices.list.length > 0 ? notices.list.join(msg.handler.sentenceSeparator) : null;
    return { table, notice, inferredShiftJis };
  }
}

/** Excel のシート（Excel の「テーブル」があればそれぞれ）を1つずつテーブルにする。 */
async function readExcel(
  next: Workbook, file: Blob, fileName: string, onProgress: Progress, truncateLongText = false, inferChoices = true, autoColors = true,
): Promise<LoadResult> {
  const fail = (message: string): LoadResult => ({ ok: false, message: msg.handler.cantOpen(fileName, message) });
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    let read: ReadSheets;
    if (head[0] === 0x50 && head[1] === 0x4b) read = await readXlsx(file, onProgress);
    else if (isCompoundFile(head)) read = await readXls(file, onProgress);
    else return fail(msg.handler.notExcel);
    const ctx = { ...fileContext(), autoColors };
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
      const { table, errorRows, ...changes } = regionToTable(grid, region, { id: next.newTableId(), ctx, truncateLongText, inferChoices, keepBlankRows: next.keepBlankRows && grid.tables.length > 0 });
      tables.push(table);
      errors += errorsIn(grid, region);
      skippedErrorRows += errorRows;
      merges += mergesIn(grid, region);
      parts.push({ ...changes, ...(regions.length > 1 && { tableName: table.name }) });
    }
    if (tables.length === 0) return fail(msg.handler.noTableValues);
    const notices = importNotices(parts, truncateLongText);
    if ("needTruncate" in notices) return { ok: false, message: notices.needTruncate, needTruncate: true };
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
    return { ok: true, tables, notice, font: read.font?.name ?? null };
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
