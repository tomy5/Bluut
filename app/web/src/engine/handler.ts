import { isClipboardCsv } from "../shared/tsv";
import { debugMessages } from "../shared/i18n/debug";
import { checkedScripts } from "./scripts";
import { scriptMessages } from "../shared/i18n/bookScripts";
import { writeCsv } from "./io/csv/csvWriter";
import { setLocale } from "../shared/i18n";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS } from "./io/parseNumber";
import type { Delimiter } from "../shared/csvTokenizer";
import { TYPE_LABELS } from "../shared/schema";
import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  nothingToSave,
  type EditResult,
  type MacroPause,
  type EditedWidthSamples,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
  type FileFormat,
  type FindFirst,
  type FindFrom,
  type FindQuery,
  type FindResult,
  type ImportColumnSpec,
  type RenamedName,
  type ReplaceResult,
  type SaveStatus,
} from "../shared/protocol";
import { readXlsx, SpreadsheetError, type ReadSheets } from "./io/excel/xlsxReader";
import { isCompoundFile, readXls } from "./io/excel/xlsReader";
import { errorsIn, mergesIn, regionToTable } from "./io/excel/sheetGrid";
import { XmlError } from "./io/excel/xml";
import { importNotices, type ImportNoticePart } from "./io/importNotices";
import { CsvLoadError, delimiterFromFileName, importCsv, previewCsv, tableNameFromFile, type DelimiterChoice } from "./io/csv/csvLoader";
import { XlsxError, writeXlsx } from "./io/excel/xlsx";
import { FILE_EXTENSION, FileFormatError, packBook, readBluutInto, writeBluut, writeSnapshotFile } from "./io/bluut/bluut";
import { ZipError, type PackedBlob } from "./io/zip";
import type { BookConstant } from "./store/constant";
import { tableFromClipboardHtml, tableToClipboard } from "./io/clipboard/tableClipboard";
import type { Table } from "./store/table";
import { EditedWidths, widestTexts } from "./query/widest";
import { defaultContext, fileContext } from "./types/values";
import { cellEditText, columnQueryAt, findInTable, ReplaceLimitError, replacementsInTable, SearchTimeoutError, tableStamp, type MatchRunner } from "./search/find";
import { compileSearch } from "./search/matcher";
import { LocalRunner } from "./search/runner";
import { inputError, inspectColumn, refreshViolations, ruleError } from "./validation";
import { EditError, Workbook, type Blanks, type ContentStamp } from "./workbook";
import { conditionFromCell, filterValues, FilterError, matchRows, predicateForAll } from "./query/filter";
import type { WorkerGroup } from "./parallel";
import { duplicateColumns, duplicateCounts } from "./query/duplicates";
import { checkTable, checkStatus } from "./query/dataCheck";
import type { ColumnFilter, DataCheckResult, FilterCondition } from "../shared/protocol";
import { msg } from "../shared/i18n";

export type Emit = (message: EngineMessage) => void;

const cancelled = () => ({ ok: false, cancelled: true, message: msg.filter.cancel } as const);

export type EngineOptions = {
  /** リクエストと関係なく画面へ知らせる */
  onEvent?: (event: EngineEvent) => void;
  dataCheckWorkers?: WorkerGroup;
  formulaWorkers?: WorkerGroup;
  sortWorkers?: WorkerGroup;
  searchWorkers?: WorkerGroup;
  /**
   * 正規表現の照らし合わせの受け持ちを作る。Worker では検索用の Worker に任せ、時間がかかりすぎたら止める。
   * ないとき（単体テスト）は同じスレッドで照らし合わせる
   */
  createRegexRunner?: () => MatchRunner;
};

/** ほかのメッセージに順番を譲る（setTimeout より待ちが短い） */
function yieldToEvents(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}


/**
 * 計算エンジン本体。Worker に届いたリクエストを処理する。
 * postMessage から切り離しておき、単体テストで直接呼べるようにする。
 */
/** ファイル名に使えない文字（\ / : * ? " < > | と制御文字）を _ にする */
function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
}

/** 新しいブックの名前（保存するときにファイル名を付けると、その名前になる） */
const NEW_BOOK_NAME = "Book";
/** ブックの名前の長さの上限（長いファイル名は切る） */
const MAX_BOOK_NAME = 100;

export function createEngine(options: EngineOptions = {}) {
  /** 開いているブックの内容 */
  let wb = new Workbook(defaultContext);
  const editedWidths = new EditedWidths();
  let saveCache = new Map<string, PackedBlob>();
  /** 開いているブックの名前（開いたファイル・保存したファイルの名前から拡張子を除いたもの） */
  let bookName = NEW_BOOK_NAME;
  /** ブックに名前が付いているか（ファイルを開いた・保存した・ダウンロードの前に名前を付けた）。付いていなければヘッダーに名前を出さない */
  let bookNamed = false;
  /** 保存の状態（最後に知らせたもの） */
  let status: SaveStatus = "saved";
  /** 今の保存の状態。内容の変更があれば unsaved、見た目の設定だけなら viewUnsaved */
  const currentStatus = (): SaveStatus => (wb.contentChanged() ? "unsaved" : wb.viewChanged() ? "viewUnsaved" : "saved");
  /** 保存の状態が変わったら知らせる */
  const reportStatus = () => {
    const now = currentStatus();
    if (now === status) return;
    status = now;
    notify({ type: "saveStatus", status: now });
  };
  /** 内容が変わるたびに増える番号（ファイルに書いているあいだに変わったかを見分ける） */
  let revision = 0;
  // クリップボードへの書き込み中に、同じ座標が別の値を指すようになったら消さない。
  let cutVersion = 0;
  /** いちばん新しく作った、手元のファイルに書く内容（fileContent）の番号と印。書けたら（fileSaved）これを保存したときの内容とする */
  let lastContent: { revision: number; stamp: ContentStamp; blanks: Blanks["inTables"] } | null = null;
  const notify = (event: EngineEvent) => options.onEvent?.(event);

  /** 型に合わない入力などを、エラーではなく結果として返す操作 */
  function tryEdit(edit: () => void): EditResult {
    try {
      edit();
      return { ok: true, workbook: wb.info() };
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      return e.notInChoices ? { ok: false, message: e.message, notInChoices: true } : { ok: false, message: e.message };
    }
  }

  const bookInfo = () => ({ name: bookName, named: bookNamed });

  /**
   * ブックを切り替え、最初のテーブルを開く。テーブルがなければ（新しいブック）空の表を1つ用意する。開いたところを「保存済み」とする
   */
  function switchBook(next: Workbook, name: string, named: boolean, calculated = false): string | null {
    lastContent = null;
    wb = next;
    cutVersion++;
    saveCache = new Map();
    bookName = name;
    bookNamed = named;
    // 計算列は式だけを保存しているので、開いたら計算する（TODAY() も今日の日付になる）
    if (!calculated) wb.recalc();
    const activeTableId = wb.tables[0]?.id ?? wb.createTable(false);
    // 開いたときの状態を「保存したとき」とする。ここから内容が変われば「未保存」にする
    // （空の行・列・テーブルを足す・消すだけなら変わったことにしない。元に戻して保存したときの状態に戻れば「保存済み」に戻す）
    wb.markSaved();
    status = "saved";
    wb.onChange = () => {
      revision++;
      cutVersion++;
      reportStatus();
    };
    // 見た目の設定は、ファイルに書いているあいだに変わったかの見分け（revision）には数えない
    wb.onViewChange = () => {
      cutVersion++;
      reportStatus();
    };
    notify({ type: "saveStatus", status: "saved" });
    return activeTableId;
  }

  let opened = false;
  /** 起動したとき。いつも新しいブックを開く（ブラウザの中には保存しないので、前の内容は持たない） */
  function open(): EngineResult {
    if (!opened) {
      opened = true;
      switchBook(new Workbook(defaultContext), NEW_BOOK_NAME, false);
    }
    return { workbook: wb.info(), activeTableId: wb.tables[0]?.id ?? null, book: bookInfo() };
  }

  /** 新しいブックにする（今のブックの変更を保存するかは、画面側で確かめてから呼ぶ） */
  function newBook(): EngineResult {
    const activeTableId = switchBook(new Workbook(defaultContext), NEW_BOOK_NAME, false);
    return { workbook: wb.info(), activeTableId, book: bookInfo() };
  }

  /** ファイル名から、新しいブックの名前を作る（拡張子を除く） */
  function bookNameFromFile(fileName: string): string {
    const base = fileName.replace(/\.[^.]*$/, "").trim().slice(0, MAX_BOOK_NAME);
    return base === "" ? NEW_BOOK_NAME : base;
  }

  /** 表・列の順に幅の候補だけを渡し、画面のフォントで測る。 */
  function importWidthSamples(book: Workbook): string[][][] {
    return book.tables.map((table) => table.columns.map((column) => widestTexts(table, column)));
  }

  /**
   * CSV・TSV を新しいブックとして開く。型は先頭の行から推測し、確かめる画面は出さない。
   * 推測した型に合わない値が後ろの行にあれば、値を消さないよう、その列をテキストの列にして読み直し、知らせる
   */
  async function openCsv(
    file: Blob,
    fileName: string,
    onProgress: (done: number, total: number) => void,
    truncateLongText = false,
    signal?: AbortSignal,
  ): Promise<EngineResult> {
    // .tsv はタブ区切り、.csv はカンマ区切り、.txt などは1行目から決める
    const delimiter = delimiterFromFileName(fileName);
    try {
      const loaded = await loadDelimited(file, tableNameFromFile(fileName), delimiter, onProgress, truncateLongText);
      if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
      const { table, notice } = loaded;
      const next = new Workbook(defaultContext);
      next.loadTables([table]);
      const widthSamples = importWidthSamples(next);
      if (signal) await yieldToEvents();
      signal?.throwIfAborted();
      const activeTableId = switchBook(next, bookNameFromFile(fileName), true);
      return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), widthSamples, notice };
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
    onProgress?: (done: number, total: number) => void,
    truncateLongText = false,
    source: "file" | "clipboard" = "file",
  ): Promise<{ table: Table; notice: string | null } | { needTruncate: string }> {
    const ctx = fileContext();
    {
      const preview = await previewCsv(file, ctx, delimiter, source);
      const specs: ImportColumnSpec[] = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
      const options = { id: "t1", name, ctx, delimiter, truncateLongText, ...(onProgress && { onProgress }) };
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
  async function openExcel(
    file: Blob,
    fileName: string,
    onProgress: (done: number, total: number) => void,
    truncateLongText = false,
    signal?: AbortSignal,
  ): Promise<EngineResult> {
    const fail = (message: string): EngineResult => ({ ok: false, message: msg.handler.cantOpen(fileName, message) });
    try {
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      let read: ReadSheets;
      if (head[0] === 0x50 && head[1] === 0x4b) read = await readXlsx(file, onProgress);
      else if (isCompoundFile(head)) read = await readXls(file, onProgress);
      else return fail(msg.handler.notExcel);
      const ctx = fileContext();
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
        const { table, failures, rounded, tooLong, yearless, assumedCurrency, droppedCurrency, mixedUnits, errorRows } = regionToTable(grid, region, { id: next.newTableId(), ctx, truncateLongText });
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
      const opened = msg.handler.opened(fileName, tables.map((t) => msg.handler.quotedTable(t.name)).join(msg.handler.tableSeparator));
      const notice = list.length > 0 ? [opened, ...list].join(msg.handler.sentenceSeparator) : null;
      const widthSamples = importWidthSamples(next);
      if (signal) await yieldToEvents();
      signal?.throwIfAborted();
      const activeTableId = switchBook(next, bookNameFromFile(fileName), true);
      return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), widthSamples, notice, font: read.font?.name ?? null };
    } catch (e) {
      if (e instanceof SpreadsheetError || e instanceof ZipError || e instanceof XmlError) return fail(e.message);
      throw e;
    }
  }

  /** テーブルをまるごとクリップボードの形にする */
  async function copyTable(tableId: string, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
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
  async function pasteTable(
    afterTableId: string | null, html: string, text: string, truncateLongText: boolean | undefined,
    onProgress: (done: number, total: number) => void, signal?: AbortSignal,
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
        const loaded = await loadDelimited(new Blob([text]), wb.newTableName(), delimiter, onProgress, truncateLongText, "clipboard");
        if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
        ({ table: source, notice } = loaded);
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
  async function openFile(file: Blob, fileName: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<EngineResult> {
    const next = new Workbook(defaultContext);
    try {
      await readBluutInto(next, file, onProgress);
    } catch (e) {
      if (!(e instanceof FileFormatError)) throw e;
      return { ok: false, message: msg.handler.cantOpen(fileName, e.message) };
    }
    const workers = options.formulaWorkers;
    signal?.throwIfAborted();
    if (workers) await next.recalcParallel(workers);
    if (signal) await yieldToEvents();
    signal?.throwIfAborted();
    const activeTableId = switchBook(next, bookNameFromFile(fileName), true, !!workers);
    return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo() };
  }

  // ---- 履歴の時点（ディスカッション #107） ----

  /**
   * 今の状態を、名前を付けて履歴に残す。名前を先に確かめてから、列を書き出して圧縮する（重いので、名前の誤りで待たせない）。
   * 内容は、この頼みを受けた時点のもの（ほかの編集は、この頼みが終わるまで順番を待つ）
   */
  async function addSnapshot(memo: string, appVersion: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<EngineResult> {
    try {
      wb.checkSnapshotMemo(memo);
      const book = await packBook({ tables: wb.tablesWithoutBlanks(true), scripts: wb.scripts, constants: wb.constantsWithoutBlanks() }, wb.blobs, onProgress);
      if (signal) await yieldToEvents();
      signal?.throwIfAborted();
      wb.addSnapshot(memo, book, appVersion);
      return { ok: true, workbook: wb.info() };
    } catch (e) {
      if (!(e instanceof EditError || e instanceof FileFormatError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 履歴の1つの時点だけを、履歴を含まない .bluut にする。ファイル名は「ブックの名前_履歴3」 */
  async function snapshotFile(snapshotNumber: number): Promise<EngineResult> {
    try {
      const snapshot = wb.snapshotOf(snapshotNumber);
      const file = await writeSnapshotFile(snapshot, wb.blobs);
      return { ok: true, file, fileName: `${safeFileName(msg.snapshotDialog.fileName(bookName, snapshot.number))}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof EditError || e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 今の状態だけを、履歴を含まない .bluut にする。過去の時点にしかない値は入らない（辞書も、使っている値だけを書く） */
  async function copyWithoutHistory(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      if (wb.isBlank()) return { ok: false, message: nothingToSave() };
      const tables = wb.tablesWithoutBlanks(true);
      const constants = wb.constantsWithoutBlanks();
      if (!wb.scripts && tables.length === 0 && constants.length === 0) return { ok: false, message: nothingToSave() };
      const file = await writeBluut({ tables, scripts: wb.scripts, constants }, { onProgress });
      return { ok: true, file, fileName: `${safeFileName(bookName)}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 今のブックをBluut 形式に変換する。ファイル名はブックの名前から作る */
  async function saveFile(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      if (wb.isBlank()) return { ok: false, message: nothingToSave() };
      // 空のテーブル・行・列は、ファイルにだけ入れない（ブックの内容は変えない）
      const file = await writeBluut({ tables: wb.tablesWithoutBlanks(true), scripts: wb.scripts, constants: wb.constantsWithoutBlanks(), snapshots: wb.snapshots, nextSnapshotNumber: wb.nextSnapshotNumber, blobs: wb.blobs }, { onProgress, cache: saveCache });
      return { ok: true, file, fileName: `${safeFileName(bookName)}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 手元のファイルに保存内容。空のテーブル・行・列は入れない（ダウンロードと同じ） */
  async function fileContent(format: FileFormat, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    lastContent = null;
    if (wb.isBlank()) return { ok: false, message: nothingToSave() };
    if (format !== "bluut" && wb.hasScripts) {
      return { ok: false, message: scriptMessages().format };
    }
    // 未編集の再試行でも、前の保存完了・中止を区別する。
    const at = ++revision;
    // ほかの編集は、この頼みが終わるまで順番を待つ（worker.ts）ので、ここで取る印はファイルの内容と同じ
    // 数式も書くのは .bluut だけなので、数式が使う空の列を残すのも .bluut だけ
    const keepFormulaColumns = format === "bluut";
    const blanks = wb.findBlanks(keepFormulaColumns);
    const prepared = (file: Blob, renamed: RenamedName[] = []) => {
      lastContent = { revision: at, stamp: wb.contentStamp(), blanks: blanks.inTables };
      return { ok: true, file, fileName, revision: at, renamed } as const;
    };
    const tables = wb.tablesWithoutBlanks(keepFormulaColumns, blanks);
    const fileName = `${safeFileName(bookName)}.${format}`;
    try {
      if (format === "csv" || format === "tsv") {
        const label = format === "csv" ? "CSV" : "TSV";
        // 定数だけのブックなど、空のテーブルを除くと何も残らないとき
        if (tables.length === 0) return { ok: false, message: msg.app.noTableFor(label) };
        if (tables.length > 1) {
          return {
            ok: false,
            message: msg.handler.oneTableOnly(label, tables.length),
          };
        }
        return prepared(await writeCsv(tables[0]!, onProgress, format === "tsv" ? "\t" : ","));
      }
      if (format === "xlsx") {
        const { file, renamed } = await writeXlsx(tables, { onProgress });
        return prepared(file, renamed);
      }
      return prepared(await writeBluut({ tables, scripts: wb.scripts, constants: wb.constantsWithoutBlanks(), snapshots: wb.snapshots, nextSnapshotNumber: wb.nextSnapshotNumber, blobs: wb.blobs }, { onProgress, cache: saveCache }));
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof XlsxError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /**
   * 手元のファイルに書けた。現在の内容が、書いた内容（fileContent のとき）と同じなら「保存済み」にする。
   * 書いているあいだに変わっていても、比べる元は書いた内容に替える（前に保存した内容のままだと、元に戻したときにファイルと違うのに「保存済み」になる）
   */
  function fileSaved(at: number, name: string, keepBlanks: boolean): EngineResult {
    if (lastContent?.revision !== at) return { ok: true, book: bookInfo(), saved: false };
    bookName = name.trim().slice(0, MAX_BOOK_NAME) || bookName;
    bookNamed = true;
    const { stamp, blanks } = lastContent;
    lastContent = null;
    wb.markSaved(stamp);
    // 書き込み中に表が変わった場合は、保存時の行・列の位置を使わない。
    const cleaned = !keepBlanks && revision === at && wb.removeSavedBlanks(blanks);
    status = currentStatus();
    notify({ type: "saveStatus", status });
    return { ok: true, book: bookInfo(), saved: !wb.contentChanged(), ...(cleaned && { workbook: wb.info() }) };
  }

  /** ダウンロードの前に、使う人が入力した名前をブックに付ける（空なら今の名前のまま） */
  function setBookName(name: string): EngineResult {
    const next = name.trim().slice(0, MAX_BOOK_NAME);
    if (next === "") return { book: bookInfo() };
    bookName = next;
    bookNamed = true;
    return { book: bookInfo() };
  }

  /** テーブル1つを CSV（delimiter が "\t" なら TSV）にする。ファイル名はテーブルの名前から作る */
  async function exportCsv(tableId: string, delimiter: Delimiter, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    const table = wb.tables.find((t) => t.id === tableId);
    if (!table) return { ok: false, message: msg.handler.tableNotFound };
    const extension = delimiter === "\t" ? "tsv" : "csv";
    const kept = wb.isBlankTable(table) ? undefined : wb.tablesWithoutBlanks().find((t) => t.id === tableId);
    if (!kept) return { ok: false, message: msg.handler.emptyTable };
    return { ok: true, file: await writeCsv(kept, onProgress, delimiter), fileName: `${safeFileName(table.name)}.${extension}` };
  }

  /** ブック全体を Excel 形式にする。ファイル名はブックの名前から作る */
  async function exportXlsx(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      if (wb.isBlank()) return { ok: false, message: nothingToSave() };
      const { file, renamed } = await writeXlsx(wb.tablesWithoutBlanks(), { onProgress });
      return { ok: true, file, fileName: `${safeFileName(bookName)}.xlsx`, renamed };
    } catch (e) {
      if (!(e instanceof XlsxError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  // ---- 検索と置換 ----

  const localRunner = new LocalRunner();
  let regexRunner: MatchRunner | null = null;
  /** 正規表現は（あれば）検索用の Worker で、ふつうの検索は同じスレッドで照らし合わせる（爆発しないため） */
  const runnerFor = (query: FindQuery): MatchRunner =>
    query.regex ? (regexRunner ??= options.createRegexRunner?.() ?? localRunner) : localRunner;
  const validationRunner = () => runnerFor({ query: "", regex: true });

  async function validateColumns(tableId: string, start: number, end: number, values: (col: number) => Iterable<string>) {
    const columns = wb.table(tableId).columns;
    for (let col = Math.max(0, start); col < Math.min(end, columns.length); col++) {
      const { meta } = columns[col]!;
      if (!meta.validation) continue;
      const error = await inputError(meta, values(col), validationRunner);
      if (error) throw new EditError(error);
    }
  }

  // 全行の再計算中は新旧の値が混ざるため、検索も完了を待つ。
  let recalculating: Promise<void> | undefined;
  let activeFind: AbortController | undefined;

  /**
   * テーブルを探す。順番待ちの外で呼ばれ、少しずつ進めてほかのメッセージに順番を譲る。
   * 新しい検索が来た・ブックが替わった・表が変わったときはやめて "stopped" を返す（画面は新しい表で探し直す）
   */
  async function find(
    tableId: string,
    query: FindQuery,
    from: FindFrom | undefined,
    onProgress: (done: number, total: number) => void,
    onFirst: (cell: FindFirst) => void,
  ): Promise<FindResult> {
    activeFind?.abort();
    activeFind = new AbortController();
    const { signal } = activeFind;
    if (recalculating) await recalculating;
    if (signal.aborted) return { status: "stopped" };
    const compiled = compileSearch(query);
    if (!compiled.ok) return { status: "error", message: compiled.message };
    const current = wb;
    const table = current.tables.find((t) => t.id === tableId);
    if (!table) return { status: "stopped" };
    const unchanged = tableStamp(table);
    const control = {
      shouldStop: () => signal.aborted || wb !== current || !current.tables.includes(table) || !unchanged(),
      pause: yieldToEvents,
      onProgress,
    };
    try {
      const found = await findInTable(table, query, runnerFor(query), control, undefined, from && { ...from, onFirst: (cell) => !control.shouldStop() && onFirst(cell) },
        options.searchWorkers && { ...options.searchWorkers, signal });
      if (!found || control.shouldStop()) return { status: "stopped" };
      return { status: "done", ...found };
    } catch (e) {
      if (signal.aborted) return { status: "stopped" };
      if (e instanceof SearchTimeoutError) return { status: "error", message: e.message };
      throw e;
    }
  }

  /** 1つのセルの当たる所を置き換える */
  async function replaceCell(tableId: string, row: number, col: number, query: FindQuery, replacement: string): Promise<ReplaceResult> {
    const compiled = compileSearch(query);
    if (!compiled.ok) return { ok: false, message: compiled.message };
    const table = wb.table(tableId);
    const text = cellEditText(table, row, col);
    const cellQuery = columnQueryAt(table, col, query);
    if (text === null || text === "" || cellQuery === "skip") return { ok: false, message: msg.handler.notFoundInCell };
    try {
      const [next] = await runnerFor(query).replace(cellQuery, replacement, [text]);
      if (next === null || next === undefined) return { ok: false, message: msg.handler.notFoundInCell };
      if (next !== text) {
        const message = await inputError(table.columns[col]!.meta, [next], validationRunner);
        if (message) return { ok: false, message };
      }
      const applied = next === text ? { applied: 0, rejected: 0, firstError: null, tooLong: 0, firstTooLong: null } : wb.applyReplacements(tableId, [{ col, row, text: next }], msg.history.replace);
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError) return { ok: false, message: e.message };
      throw e;
    }
  }

  /** テーブル全体の当たる所を置き換える。先に全部の新しい文字を作ってから、1回の「元に戻す」にまとめて書く */
  async function replaceAll(tableId: string, query: FindQuery, replacement: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<ReplaceResult> {
    const compiled = compileSearch(query);
    if (!compiled.ok) return { ok: false, message: compiled.message };
    const table = wb.table(tableId);
    try {
      if (signal?.aborted) return cancelled();
      // 順番待ちの中で行うので、作っているあいだに表は変わらない
      const edits = await replacementsInTable(table, query, replacement, runnerFor(query), { shouldStop: () => !!signal?.aborted, pause: yieldToEvents, onProgress });
      if (!edits || signal?.aborted) return cancelled();
      const ruled = new Map<number, string[]>();
      for (const { col, text } of edits) {
        if (!table.columns[col]!.meta.validation) continue;
        const values = ruled.get(col);
        if (values) values.push(text);
        else ruled.set(col, [text]);
      }
      for (const [col, values] of ruled) {
        const message = await inputError(table.columns[col]!.meta, values, validationRunner);
        if (signal?.aborted) return cancelled();
        if (message) return { ok: false, message };
      }
      if (signal) await yieldToEvents();
      if (signal?.aborted) return cancelled();
      // ここから先は履歴と表を一括で更新するため、中止しない。
      const applied = wb.applyReplacements(tableId, edits, msg.history.replaceAll);
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError || e instanceof ReplaceLimitError) return { ok: false, message: e.message };
      throw e;
    }
  }

  // ---- 絞り込み ----

  /**
   * 条件で絞り込み直す（見た目だけの設定なので、元に戻す記録にも保存していない変更にもしない）。
   * 順番待ちの中で、少しずつ進めてほかのメッセージに順番を譲る。条件が正しくなければ理由を返す
   */
  async function applyFilter(tableId: string, filters: ColumnFilter[], onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<EditResult> {
    const table = wb.table(tableId);
    if (signal?.aborted) return cancelled();
    if (filters.length === 0) {
      table.setFilter([], null);
      return { ok: true, workbook: wb.info() };
    }
    try {
      const predicate = predicateForAll(table, filters, defaultContext());
      const shown = await matchRows(table, predicate, { shouldStop: () => !!signal?.aborted, pause: yieldToEvents, onProgress });
      if (signal && shown) await yieldToEvents();
      if (!shown || signal?.aborted) return cancelled();
      table.setFilter(filters, shown);
      return { ok: true, workbook: wb.info() };
    } catch (e) {
      if (e instanceof FilterError) return { ok: false, message: e.message };
      throw e;
    }
  }

  /** 列の条件を変えて（null なら消して）、ほかの列の条件と合わせて絞り込み直す */
  function setFilter(tableId: string, columnId: string, condition: FilterCondition | null, onProgress: (done: number, total: number) => void, signal?: AbortSignal) {
    const table = wb.table(tableId);
    if (table.columnIndex(columnId) < 0) throw new EditError(msg.check.columnNotFound);
    const others = table.filters.filter((f) => f.columnId !== columnId);
    const filters = condition ? [...others, { columnId, condition }] : others;
    return applyFilter(tableId, filters, onProgress, signal);
  }

  // ---- 健康診断 ----

  /**
   * 開いている表の見えている行だけを対象に、列ごとに健康診断の件数を数える。
   * 順番待ちの中で行うので、数えているあいだに表は変わらない。窓を閉じたら途中でやめる
   */
  async function dataCheck(tableId: string, onProgress: (done: number, total: number) => void, columnId?: string, signal?: AbortSignal): Promise<DataCheckResult> {
    const table = wb.table(tableId);
    let targets = table.columns;
    if (columnId !== undefined) {
      const column = table.columns[table.columnIndex(columnId)];
      if (!column) throw new EditError(msg.check.columnNotFound);
      targets = [column];
    }
    const workers = options.dataCheckWorkers;
    const columns = await checkTable(table, { shouldStop: () => !!signal?.aborted, pause: yieldToEvents, onProgress },
      workers && signal ? { ...workers, signal } : workers, targets);
    if (!columns) return { status: "stopped" };
    return { status: "done", rows: table.viewCount(), filtered: table.filtered, columns };
  }

  async function run(request: EngineRequest, emit: Emit, signal?: AbortSignal): Promise<EngineResult> {
    const onProgress = (loaded: number, total: number) => {
      emit({ id: request.id, kind: "progress", loaded, total });
      signal?.throwIfAborted();
    };
    switch (request.type) {
      case "ping":
        return { protocolVersion: ENGINE_PROTOCOL_VERSION };
      case "setLocale":
        await setLocale(request.locale);
        return { locale: request.locale };
      case "open":
        return open();
      case "newBook":
        return newBook();
      case "saveFile":
        return saveFile(onProgress);
      case "addSnapshot":
        return addSnapshot(request.memo, request.appVersion, onProgress, signal);
      case "setSnapshotMemo":
        return tryEdit(() => wb.setSnapshotMemo(request.snapshotNumber, request.memo));
      case "deleteSnapshot":
        return tryEdit(() => wb.deleteSnapshot(request.snapshotNumber));
      case "snapshotFile":
        return snapshotFile(request.snapshotNumber);
      case "copyWithoutHistory":
        return copyWithoutHistory(onProgress);
      case "fileContent":
        return fileContent(request.format, onProgress);
      case "discardSave":
        if (lastContent?.revision === request.revision) lastContent = null;
        return { ok: true };
      case "fileSaved":
        return fileSaved(request.revision, request.name, request.keepBlanks === true);
      case "setBookName":
        return setBookName(request.name);
      case "exportCsv":
        return exportCsv(request.tableId, request.delimiter ?? ",", onProgress);
      case "exportXlsx":
        return exportXlsx(onProgress);
      case "openFile":
        return openFile(request.file, request.fileName, onProgress, signal);

      case "openCsv":
        return openCsv(request.file, request.fileName, onProgress, request.truncateLongText, signal);
      case "openExcel":
        return openExcel(request.file, request.fileName, onProgress, request.truncateLongText, signal);

      case "getRows": {
        const table = wb.table(request.tableId);
        const count = Math.min(request.count, MAX_ROWS_PER_REQUEST);
        const repeats = table.repeatFlags(request.start, count);
        const rowNumbers = table.rowNumbers(request.start, count);
        const errors = table.errorMessages(request.start, count);
        const violations = table.violationFlags(request.start, count);
        return {
          start: request.start,
          columns: table.readRows(request.start, count),
          ...(repeats && { repeats }),
          ...(rowNumbers && { rowNumbers }),
          ...(errors && { errors }),
          ...(violations && { violations }),
        };
      }
      case "getEditText":
        return { text: wb.getEditText(request.tableId, request.row, request.columnId) };
      case "createTable": {
        const tableId = wb.createTable();
        return { tableId, workbook: wb.info() };
      }
      case "setCell": {
        const meta = wb.table(request.tableId).columns.find((column) => column.meta.id === request.columnId)?.meta;
        if (meta?.validation) {
          const message = await inputError(meta, [request.input], validationRunner);
          if (message) return { ok: false, message };
        }
        let done = { col: -1, typeNotice: null as string | null };
        const result = tryEdit(() => {
          done = wb.setCell(request.tableId, request.row, request.columnId, request.input, request.addChoice ?? false);
        });
        if (!result.ok) return result;
        const display = done.col < 0 ? "" : (wb.table(request.tableId).readRows(request.row, 1)[done.col]?.[0] ?? "");
        return { ...result, display, typeNotice: done.typeNotice };
      }
      case "pasteCells": {
        const { tableId, col, values } = request;
        const width = values.reduce((n, line) => Math.max(n, line.length), 0);
        await validateColumns(tableId, col, col + width, function* (c) {
          for (const line of values) yield line[c - col] ?? "";
        });
        const summary = wb.pasteCells(request.tableId, request.row, request.col, request.values, undefined, request.confirmed);
        return { ...summary, workbook: wb.info() };
      }
      case "insertNow": {
        const { tableId, range, kind, now } = request;
        let line: string[] | undefined;
        await validateColumns(tableId, range.colStart, range.colEnd, (col) => {
          line ??= wb.nowLine(tableId, range, kind, now);
          return [line[col - range.colStart]!];
        });
        const summary = wb.insertNow(request.tableId, request.range, request.kind, request.now);
        return { ...summary, workbook: wb.info() };
      }
      case "clearCells":
        if (request.cutVersion !== undefined && request.cutVersion !== cutVersion) {
          return { workbook: wb.info(), skipped: true };
        }
        wb.clearCells(request.tableId, request.range);
        return { workbook: wb.info() };
      case "trimEdgeSpace": {
        const { tableId, columnId } = request;
        const col = wb.table(tableId).columnIndex(columnId);
        await validateColumns(tableId, col, col + 1, function* () {
          for (const [, text] of wb.trimmedCells(tableId, columnId)) yield text;
        });
        wb.trimEdgeSpace(tableId, columnId);
        return { workbook: wb.info() };
      }
      case "decodeUrls": {
        // 先に戻してから、変えたあとのブックの情報を返す
        const { tableId, range } = request;
        await validateColumns(tableId, range.colStart, range.colEnd, (col) => wb.generatedInputs(tableId, range, col, "decodeUrls"));
        const done = wb.decodeUrls(request.tableId, request.range);
        return { workbook: wb.info(), ...done };
      }
      case "fillDown":
        try {
          const { tableId, range } = request;
          await validateColumns(tableId, range.colStart, range.colEnd, (col) => wb.generatedInputs(tableId, range, col, "fillDown"));
          const done = wb.fillDown(request.tableId, request.range, request.overwrite ?? false);
          if (done.overwrite > 0) return { ok: false, needOverwrite: done.overwrite };
          return { ok: true, workbook: wb.info(), filled: done.filled };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        }
      case "copyCells":
        return { cutVersion, text: wb.copyCells(request.tableId, request.range, request.confirmed) };
      case "addRows":
        wb.addRows(request.tableId, request.at, 1);
        return { workbook: wb.info() };
      case "promoteHeaders": {
        let changed = 0;
        const result = tryEdit(() => { changed = wb.promoteHeaders(request.tableId); });
        return result.ok ? { ...result, changed } : result;
      }
      case "deleteRows":
        wb.deleteRows(request.tableId, request.start, request.end);
        return { workbook: wb.info() };
      case "sortRows":
        await wb.sortRows(request.tableId, request.keys, options.sortWorkers);
        return { workbook: wb.info() };
      case "duplicateColumns":
        return duplicateColumns(wb.table(request.tableId), { shouldStop: () => !!signal?.aborted, pause: yieldToEvents });
      case "duplicateCounts": {
        const counts = await duplicateCounts(wb.table(request.tableId), { shouldStop: () => !!signal?.aborted, pause: yieldToEvents });
        if (!counts) throw signal?.reason;
        return { counts };
      }
      case "countDuplicates":
        try {
          return { ok: true, ...await wb.previewDuplicates(request.tableId, request.columnIds, yieldToEvents, signal) };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        }
      case "removeDuplicates":
        try {
          const removed = wb.removeDuplicates(request.tableId, request.columnIds);
          return { ok: true, workbook: wb.info(), removed };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        }

      case "addColumns": {
        const columnIds = wb.addColumns(request.tableId, request.at, 1);
        return { columnIds, workbook: wb.info() };
      }
      case "deleteColumns":
        return tryEdit(() => wb.deleteColumns(request.tableId, request.columnIds));
      case "moveColumns":
        wb.moveColumns(request.tableId, request.start, request.count, request.to);
        return { workbook: wb.info() };
      case "previewValidation": {
        const table = wb.table(request.tableId);
        const column = table.columns[table.columnIndex(request.columnId)];
        if (!column) return { ok: false, message: msg.check.columnNotFound };
        const message = ruleError(request.validation, column.meta);
        if (message) return { ok: false, message };
        try {
          const meta = { ...column.meta, validation: request.validation };
          const { count } = await inspectColumn(table, column, meta, validationRunner);
          return { ok: true, count };
        } catch (e) {
          if (e instanceof SearchTimeoutError) return { ok: false, message: e.message };
          throw e;
        }
      }
      case "updateColumn":
        return tryEdit(() => {
          wb.updateColumn(request.tableId, request.columnId, request.changes);
          if (request.changes.width !== undefined) editedWidths.setManual(wb.table(request.tableId), request.columnId, true);
        });
      case "summaryPreview":
        return { results: wb.summaryPreview(request.tableId, request.columnId) };
      case "widestTexts":
        return { texts: wb.widestTexts(request.tableId, request.columnId) };
      case "setImportWidths":
        for (const table of request.tables) wb.setColumnWidths(table.tableId, table.widths, true);
        return { workbook: wb.info() };
      case "setEditedWidths": {
        const table = wb.tables.find((t) => t.id === request.tableId);
        if (table && editedWidths.accept(table, request.revision)) wb.setColumnWidths(table.id, request.widths, true);
        return {};
      }
      case "setColumnWidths":
        wb.setColumnWidths(request.tableId, request.widths);
        for (const { columnId } of request.widths) editedWidths.setManual(wb.table(request.tableId), columnId, false);
        return { workbook: wb.info() };
      case "countChoiceUse":
        return { count: wb.countChoiceUse(request.tableId, request.columnId, request.optionId) };
      case "previewTypeChange":
        return wb.previewTypeChange(request.tableId, request.columnId, request.columnType);
      case "changeType":
        wb.changeType(request.tableId, request.columnId, request.columnType);
        return { workbook: wb.info() };
      case "previewFormula":
        return wb.previewFormula(request.tableId, request.columnId, request.formula);
      case "setFormula":
        try {
          const pending = wb.setFormula(request.tableId, request.columnId, request.formula, options.formulaWorkers);
          if (pending) {
            activeFind?.abort();
            recalculating = pending;
            await pending;
          }
          return { ok: true, workbook: wb.info() };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        } finally {
          recalculating = undefined;
        }
      case "previewSummaryFormula":
        return wb.previewSummaryFormula(request.tableId, request.columnId, request.formula);
      case "setSummaryFormula":
        return tryEdit(() => wb.setSummaryFormula(request.tableId, request.columnId, request.formula));
      case "addConstant": {
        const constantId = wb.addConstant();
        return { ok: true, workbook: wb.info(), constantId };
      }
      case "updateConstant":
        return tryEdit(() => wb.updateConstant(request.constantId, request.changes));
      case "setScripts": {
        try {
          // マクロの編集中に変わった関数は保持し、マクロが入れ替わっていたら反映しない。
          if (request.expectedMacros && JSON.stringify(request.expectedMacros) !== JSON.stringify(wb.scripts?.macros ?? [])) {
            return { ok: false, message: debugMessages().offline };
          }
          const scripts = checkedScripts(request.expectedMacros
            ? { functions: wb.scripts?.functions ?? "", macros: request.scripts.macros }
            : request.scripts);
          const source = scripts?.functions;
          const functions = source?.trim() ? await (await import("./formula/custom")).compileFunctions(source) : undefined;
          for (const macro of scripts?.macros ?? []) {
            if (!wb.scripts?.macros.some((m) => m.source === macro.source)) {
              await (await import("../macro/runtime")).validateMacro(macro.source, wb);
            }
          }
          wb.setScripts(scripts, functions);
          return { ok: true, workbook: wb.info() };
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : scriptMessages().invalid };
        }
      }
      case "runMacro": {
        let failureLog = "";
        try {
          if (request.expectedMacros && JSON.stringify(request.expectedMacros) !== JSON.stringify(wb.scripts?.macros ?? [])) {
            return { ok: false, message: debugMessages().offline };
          }
          const source = "source" in request ? request.source : wb.scripts?.macros.find((m) => m.name === request.name)?.source;
          if (!source?.trim()) return { ok: false, message: scriptMessages().missing };
          const { runMacro } = await import("../macro/runtime");
          const copy = wb.macroCopy();
          let changed = false;
          const debug = request.debug;
          // 通常の操作は順番待ちのまま、再開と中止だけを専用ポートで受け取る。
          const pause = (state: MacroPause) => new Promise<boolean>((resolve) => {
            debug!.port.onmessage = (event) => resolve(event.data === true);
            debug!.port.postMessage(state);
          });
          const log = await runMacro(copy, source, () => { changed = true; }, debug && { lines: debug.lines, pause },
            (text) => { failureLog = text; });
          if (changed) wb.applyMacro(copy);
          return { ok: true, workbook: wb.info(), log };
        } catch (e) {
          return { ok: false, log: failureLog, message: e instanceof Error ? e.message : scriptMessages().invalid };
        } finally {
          request.debug?.port.close();
        }
      }
      case "deleteConstant":
        return tryEdit(() => wb.deleteConstant(request.constantId));
      case "setStripes":
        wb.setStripes(request.tableId, request);
        return { workbook: wb.info() };
      case "setReadOnly":
        wb.setReadOnly(request.tableId, request.on);
        return { workbook: wb.info() };
      case "setFrozen":
        wb.setFrozen(request.tableId, request.count);
        return { workbook: wb.info() };

      case "renameTable":
        return tryEdit(() => wb.renameTable(request.tableId, request.name));
      case "copyTable":
        return copyTable(request.tableId, onProgress);
      case "pasteTable":
        return pasteTable(request.afterTableId, request.html, request.text, request.truncateLongText, onProgress, signal);
      case "moveTable":
        wb.moveTable(request.tableId, request.to);
        return { workbook: wb.info() };
      case "duplicateTable": {
        const tableId = wb.duplicateTable(request.tableId);
        return { tableId, workbook: wb.info() };
      }
      case "deleteTable":
        wb.deleteTables(request.tableIds);
        return { workbook: wb.info() };
      case "find":
        return find(request.tableId, request.query, request.from, onProgress, (data) => emit({ id: request.id, kind: "partial", data }));
      case "cancelFind":
        activeFind?.abort();
        return {};
      case "replaceCell":
        return replaceCell(request.tableId, request.row, request.col, request.query, request.replacement);
      case "replaceAll":
        return replaceAll(request.tableId, request.query, request.replacement, onProgress, signal);
      case "setFilter":
        return setFilter(request.tableId, request.columnId, request.condition, onProgress, signal);
      case "filterByCell": {
        const table = wb.table(request.tableId);
        const index = table.columnIndex(request.columnId);
        if (index < 0 || request.row < 0 || request.row >= table.viewCount()) return { ok: false, message: msg.handler.chooseFilterCell };
        const condition = conditionFromCell(table, table.columns[index]!, table.viewSlot(request.row));
        return setFilter(request.tableId, request.columnId, condition, onProgress, signal);
      }
      case "clearFilter":
        wb.table(request.tableId).setFilter([], null);
        return { workbook: wb.info() };
      case "reapplyFilter": {
        const table = wb.table(request.tableId);
        const result = await applyFilter(request.tableId, table.filters, onProgress, signal);
        return result.ok ? result : { ...result, workbook: wb.info() };
      }
      case "dataCheckStatus":
        return checkStatus(wb.table(request.tableId), { shouldStop: () => !!signal?.aborted, pause: yieldToEvents });
      case "dataCheck":
        return dataCheck(request.tableId, onProgress, request.columnId, signal);
      case "filterValues": {
        const table = wb.table(request.tableId);
        const index = table.columnIndex(request.columnId);
        if (index < 0) return { ok: false };
        return filterValues(table, table.columns[index]!);
      }
      case "undo": {
        const label = wb.undo();
        return { workbook: wb.info(), label };
      }
      case "redo": {
        const label = wb.redo();
        return { workbook: wb.info(), label };
      }
      default: {
        const unknownType: string = (request as { type: string }).type;
        throw new EditError(msg.handler.unknownRequest(String(unknownType)));
      }
    }
  }

  return {
    /** 開いているブックの内容（テスト用） */
    get workbook() {
      return wb;
    },
    async handle(request: EngineRequest, emit: Emit, signal?: AbortSignal): Promise<EngineMessage> {
      try {
        signal?.throwIfAborted();
        const result = await run(request, emit, signal);
        // 書き出し中の最後の通知より後に届いた中止も、ファイルを渡す前に拾う。
        if (signal && (request.type === "copyTable" || request.type === "saveFile" || request.type === "exportCsv" || request.type === "exportXlsx")) {
          await yieldToEvents();
          signal.throwIfAborted();
        }
        // 変更・復元・読み込みのどの経路でも、表示と保存に同じ検査結果を渡す。
        if ("workbook" in result && result.workbook) {
          const fitSamples: EditedWidthSamples[] = [];
          for (const [i, table] of wb.tables.entries()) {
            if (await refreshViolations(table, validationRunner)) {
              result.workbook.tables[i] = wb.tableInfo(table.id);
            }
            const columns = editedWidths.track(table, result.workbook.tables[i]!);
            if (columns.length) fitSamples.push({ tableIndex: i, columns });
          }
          if (fitSamples.length) return { id: request.id, kind: "result", result, fitSamples };
        }
        return { id: request.id, kind: "result", result };
      } catch (error) {
        if (signal?.aborted && error === signal.reason) {
          if (request.type === "setFilter" || request.type === "filterByCell" || request.type === "replaceAll") {
            return { id: request.id, kind: "result", result: cancelled() };
          }
          if (request.type === "reapplyFilter") {
            return { id: request.id, kind: "result", result: { ...cancelled(), workbook: wb.info() } };
          }
          return { id: request.id, kind: "error", error: msg.filter.cancel, cancelled: true };
        }
        const message =
          error instanceof CsvLoadError || error instanceof EditError
            ? error.message
            : msg.handler.unexpected(error instanceof Error ? error.message : String(error));
        return { id: request.id, kind: "error", error: message };
      }
    },
  };
}
