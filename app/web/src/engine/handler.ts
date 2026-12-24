import type { RecoveryMeta, readRecovery, writeRecovery } from "../shared/recovery";
import { checkedScripts } from "./scripts";
import { writeCsv } from "./io/csv/csvWriter";
import { setLocale } from "../shared/i18n";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS } from "./types/parseNumber";
import type { Delimiter } from "../shared/csvTokenizer";
import { TYPE_LABELS } from "../shared/schema";
import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  nothingToSave,
  type EditResult,
  type MacroPause,
  type MacroResume,
  type EditedWidthSamples,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
  type FileFormat,
  type RenamedName,
  type SaveStatus,
} from "../shared/protocol";
import { CsvLoadError } from "./io/csv/csvLoader";
import { SearchTimeoutError, type MatchRunner } from "./search/find";
import { createSearchHandlers } from "./handlers/search";
import { openTables, importFiles, openFile, copyTable, pasteTable } from "./handlers/imports";
import { cancelled, yieldToEvents } from "./handlers/control";
import { XlsxError, writeXlsx } from "./io/excel/xlsx";
import { entriesOf, MANIFEST_NAME, readBluutInto, rememberParts, FILE_EXTENSION, FileFormatError, packBook, writeBluut, writeSnapshotFile } from "./io/bluut/codec";
import { writeZip, ZipError, type PackedBlob } from "./io/zip";
import { groupDetails } from "./query/group";
import { EditedWidths } from "./query/widest";
import { defaultContext } from "./types/values";
import { inputError, inspectColumn, refreshViolations, ruleError } from "./validation";
import { EditError, Workbook, type Blanks, type ContentStamp } from "./workbook";
import { conditionFromCell, filterValues, FilterError, filterRows, countRegexStale } from "./query/filter";
import type { WorkerGroup } from "./parallel";
import { cachedDuplicateColumns, duplicateColumns, duplicateCounts } from "./query/duplicates";
import { cachedColumnIssues, checkTable, checkStatus } from "./query/dataCheck";
import type { ColumnFilter, DataCheckResult, FilterCondition } from "../shared/protocol";
import { msg } from "../shared/i18n";

export type Emit = (message: EngineMessage) => void;

export type EngineOptions = {
  /** リクエストと関係なく画面へ知らせる */
  onEvent?: (event: EngineEvent) => void;
  recovery?: { readRecovery: typeof readRecovery; writeRecovery: typeof writeRecovery };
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

/** ファイル名に使えない文字（\ / : * ? " < > | と制御文字）を _ にする */
function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
}

/** 新しいブックの名前（保存するときにファイル名を付けると、その名前になる） */
const NEW_BOOK_NAME = "Book";
/** ブックの名前の長さの上限（長いファイル名は切る） */
const MAX_BOOK_NAME = 100;

/**
 * 計算エンジン本体。Worker に届いたリクエストを処理する。
 * postMessage から切り離しておき、単体テストで直接呼べるようにする。
 */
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

  const recoveryChange = (reset: boolean) => {
    if (options.recovery) notify({ type: "recoveryChange", reset, dirty: status !== "saved" });
  };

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
  function switchBook(next: Workbook, name: string, named: boolean, calculated = false, recovered = false) {
    // 計算列は式だけを保存しているので、開いたら計算する（TODAY() も今日の日付になる）
    if (!calculated) next.recalc();
    const activeTableId = next.tables[0]?.id ?? next.createTable(false);
    // 開いたときの状態を「保存したとき」とする。ここから内容が変われば「未保存」にする
    // （保存対象外の行・列・テーブルを足す・消すだけなら変わったことにしない。元に戻して保存したときの状態に戻れば「保存済み」に戻す）
    next.markSaved();
    // 復旧したコピーには保存済みの状態がない。編集を元に戻しても未保存のままにする。
    if (recovered) next.history.markIrreversible();
    const workbook = next.info();
    lastContent = null;
    next.keepBlankRows = wb.keepBlankRows;
    next.autoColors = wb.autoColors;
    wb = next;
    cutVersion++;
    saveCache = new Map();
    bookName = name;
    bookNamed = named;
    status = currentStatus();
    wb.onChange = () => {
      revision++;
      cutVersion++;
      reportStatus();
      recoveryChange(false);
    };
    // 見た目の設定は、ファイルに書いているあいだに変わったかの見分け（revision）には数えない
    wb.onViewChange = () => {
      cutVersion++;
      reportStatus();
      recoveryChange(false);
    };
    notify({ type: "saveStatus", status });
    recoveryChange(true);
    return { workbook, activeTableId, book: bookInfo() };
  }

  let opened = false;
  /** 起動時は空のブックを開き、利用者が選んだ場合にだけ復元する */
  function open(): EngineResult {
    if (!opened) {
      const result = newBook();
      opened = true;
      return result;
    }
    return { workbook: wb.info(), activeTableId: wb.tables[0]?.id ?? null, book: bookInfo() };
  }

  /** 新しいブックにする（今のブックの変更を保存するかは、画面側で確かめてから呼ぶ） */
  function newBook(): EngineResult {
    return switchBook(new Workbook(defaultContext), NEW_BOOK_NAME, false);
  }

  function activateImport(next: Workbook, fileName: string, calculated = false) {
    const base = fileName.replace(/\.[^.]*$/, "").trim().slice(0, MAX_BOOK_NAME);
    return switchBook(next, base || NEW_BOOK_NAME, true, calculated);
  }

  // 復旧時は絞り込みが解除される。記録する表と同じ順序に、圧縮を始める前に変換する。
  function recoveryPosition(meta: RecoveryMeta): RecoveryMeta {
    const view = meta.view;
    if (!view) return meta;
    const table = wb.tables.find(t => t.id === view.tableId);
    if (!table?.filtered) return meta;
    const { selection } = view;
    const visible = table.viewCount();
    const mapRow = (row: number) => row >= visible ? table.rowCount : table.viewPosition(row);
    const anchor = { ...selection.anchor, row: mapRow(selection.anchor.row) };
    const focus = { ...selection.focus, row: mapRow(selection.focus.row) };
    // 非表示だった行まで選択・上書きしないよう、飛び飛びの範囲は入力起点だけにする。
    const contiguous = focus.row - anchor.row === selection.focus.row - selection.anchor.row;
    return { ...meta, view: { ...view, revealSelection: true,
      selection: contiguous ? { ...selection, anchor, focus } : { anchor, focus: anchor } } };
  }

  // 通常保存と別に、空行・空列・空テーブル・未入力の定数を含む現在のブックを記録する。
  async function recordRecovery(key: string, meta: RecoveryMeta) {
    if (!options.recovery) return { ok: false };
    try {
      // await 以降は次の操作が進む。履歴で変更できるのは時点のメモと一覧。列の圧縮データは不変。
      const position = recoveryPosition(meta);
      const snapshots = wb.snapshots.map(snapshot => ({ ...snapshot }));
      const known = new Map(wb.blobs);
      const nextNumber = wb.nextSnapshotNumber;
      // 保存待ちの間に予約された復旧でも、同じ行順・版の圧縮済み列を再利用する。
      // ブック切り替え後のキャッシュとは分けるため、非同期処理の前に参照を固定する。
      const cache = saveCache;
      const source = { tables: wb.tables, constants: wb.constants, scripts: structuredClone(wb.scripts) };
      const book = await packBook(source, known, undefined, cache, true);
      const [manifest, ...entries] = entriesOf(book, snapshots, known, nextNumber);
      const parts = new Map(entries.map(entry => [entry.name, entry.packed]));
      await options.recovery.writeRecovery(key, position, manifest.data, parts);
      rememberParts(cache, book, known);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  async function restoreRecovery(key: string, previous: boolean): Promise<EngineResult> {
    if (!options.recovery) return { ok: false };
    try {
      const { meta, manifest, parts } = await options.recovery.readRecovery(key, previous);
      const file = await writeZip([{ name: MANIFEST_NAME, data: manifest }, ...Array.from(parts, ([name, packed]) => ({ name, packed }))]);
      const next = new Workbook(defaultContext);
      await readBluutInto(next, file);
      if (options.formulaWorkers) await next.recalcParallel(options.formulaWorkers);
      const name = meta.name.trim().slice(0, MAX_BOOK_NAME);
      const opened = switchBook(next, name || NEW_BOOK_NAME, !!name, !!options.formulaWorkers, true);
      const activeTableId = next.tables.find(t => t.id === meta.view?.tableId)?.id ?? opened.activeTableId;
      return { ok: true, ...opened, activeTableId, meta };
    } catch {
      return { ok: false };
    }
  }

  // ---- 履歴の時点 ----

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
      // 保存対象外の行・列・テーブルは出力からだけ除く
      const file = await writeBluut({ tables: wb.tablesWithoutBlanks(true), scripts: wb.scripts, constants: wb.constantsWithoutBlanks(), snapshots: wb.snapshots, nextSnapshotNumber: wb.nextSnapshotNumber, blobs: wb.blobs }, { onProgress, cache: saveCache });
      return { ok: true, file, fileName: `${safeFileName(bookName)}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** ダウンロードと同じ設定で、手元のファイルに書く内容を作る。 */
  async function fileContent(format: FileFormat, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    lastContent = null;
    if (wb.isBlank()) return { ok: false, message: nothingToSave() };
    if (format !== "bluut" && wb.hasScripts) {
      return { ok: false, message: msg.bookScripts.format };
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
    // 書き込み中に表が変わった場合は、保存時の行・列の位置を使わない。
    const omittedRows = blanks.some(b => b.rows.length > 0);
    const cleaned = !keepBlanks && revision === at && !(omittedRows && wb.keepBlankRows) && wb.removeSavedBlanks(blanks);
    if (omittedRows) {
      // 書き込み中に設定や表が変わり、出力から省いた行が画面に残る場合は保存済みと混同しない。
      const removed = cleaned && blanks.every(b => !b.rows.length || !b.table.readOnly);
      wb.markSaved({ ...stamp, rowsMark: removed ? wb.history.contentMark(true) : -1 });
    } else {
      wb.markSaved(stamp);
    }
    status = currentStatus();
    notify({ type: "saveStatus", status });
    recoveryChange(false);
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

  /** 書き出す行の順序を使い、絞り込みで隠れた行を含め、同じ行の複数のエラーは一度だけ数える。 */
  function exportErrorRows(tableId?: string) {
    let count = 0;
    for (const table of wb.tablesWithoutBlanks()) {
      if (tableId !== undefined && table.id !== tableId) continue;
      const errors = table.columns.flatMap(c => c.errors?.count ? [c.errors.at] : []);
      if (!errors.length) continue;
      for (let row = 0; row < table.rowCount; row++) {
        const slot = table.order[row]!;
        for (const at of errors) {
          if (!at[slot]) continue;
          count++;
          break;
        }
      }
    }
    return { count };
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

  // 全行の再計算中は新旧の値が混ざるため、検索も完了を待つ。
  let recalculating: Promise<void> | undefined;
  const { find, cancelFind, replaceCell, replaceAll, validationRunner } = createSearchHandlers(
    () => wb, () => recalculating, options.searchWorkers, options.createRegexRunner,
  );

  async function validateColumns(tableId: string, start: number, end: number, values: (col: number) => Iterable<string>) {
    const columns = wb.table(tableId).columns;
    for (let col = Math.max(0, start); col < Math.min(end, columns.length); col++) {
      const { meta } = columns[col]!;
      if (!meta.validation) continue;
      const error = await inputError(meta, values(col), validationRunner);
      if (error) throw new EditError(error);
    }
  }

  // ---- 絞り込み ----

  /**
   * 条件で絞り込み直す（見た目だけの設定なので、元に戻す記録にも保存していない変更にもしない）。
   * 順番待ちの中で、少しずつ進めてほかのメッセージに順番を譲る。条件が正しくなければ理由を返す
   */
  async function applyFilter(tableId: string, filters: ColumnFilter[], onProgress: (done: number, total: number) => void,
    signal?: AbortSignal, groups = wb.table(tableId).groups): Promise<EditResult> {
    const table = wb.table(tableId);
    if (signal?.aborted) return cancelled();
    if (!filters.length && !groups.length) {
      table.setFilter([], null);
      return { ok: true, workbook: wb.info() };
    }
    try {
      const shown = await filterRows(table, filters, groups, defaultContext(),
        { shouldStop: () => !!signal?.aborted, pause: yieldToEvents, onProgress }, validationRunner);
      if (signal && shown) await yieldToEvents();
      if (!shown || signal?.aborted) return cancelled();
      table.setFilter(filters, shown, groups);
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
      case "setKeepBlankRows": {
        const previous = status;
        wb.keepBlankRows = request.enabled;
        reportStatus();
        if (previous !== status) recoveryChange(false);
        return { enabled: wb.keepBlankRows };
      }
      case "setAutoColors":
        wb.autoColors = request.enabled;
        return { enabled: wb.autoColors };
      case "setLocale":
        await setLocale(request.locale);
        return { locale: request.locale };
      case "open":
        return open();
      case "newBook":
        return newBook();
      case "recordRecovery":
        return recordRecovery(request.key, request.meta);
      case "restoreRecovery":
        return restoreRecovery(request.key, request.previous);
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
      case "exportErrorRows":
        return exportErrorRows(request.tableId);
      case "exportCsv":
        return exportCsv(request.tableId, request.delimiter ?? ",", onProgress);
      case "exportXlsx":
        return exportXlsx(onProgress);
      case "openFile":
        return openFile(activateImport, options.formulaWorkers, request.file, request.fileName, onProgress, signal);

      case "openCsv":
      case "openExcel":
        return openTables(activateImport, request, onProgress, signal, wb.autoColors, wb.keepBlankRows);
      case "importFiles":
        return importFiles(wb, request, onProgress, signal);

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
        const summary = wb.pasteCells(request.tableId, request.row, request.col, request.values, undefined, request.confirmed, request.inferChoices);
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
      case "previewSplitColumn":
        return { ...wb.previewSplitColumn(request.tableId, request.columnId, request.separator), version: cutVersion };
      case "splitColumn":
        if (request.version !== cutVersion) throw new EditError(msg.splitColumn.changed);
        wb.splitColumn(request.tableId, request.columnId, request.separator);
        return { workbook: wb.info() };
      case "canDecodeUrls":
        return { available: wb.canDecodeUrls(request.tableId, request.range) };
      case "decodeUrls": {
        // 先に戻してから、変えたあとのブックの情報を返す
        const { tableId, range } = request;
        await validateColumns(tableId, range.colStart, range.colEnd, (col) => wb.generatedInputs(tableId, range, col, "decodeUrls"));
        const done = wb.decodeUrls(request.tableId, request.range);
        return { workbook: wb.info(), ...done };
      }
      case "fillBlanks": {
        const { tableId, range } = request;
        await validateColumns(tableId, range.colStart, range.colEnd, (col) => wb.blankFillInputs(tableId, range, col));
        const filled = wb.fillBlanks(tableId, range);
        return { workbook: wb.info(), filled };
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
      case "selectionSummary":
        return wb.selectionSummary(request.tableId, request.columnId, request.rowStart, request.rowEnd);
      case "groupDetails": {
        const target = wb.table(request.tableId);
        const source = wb.tables.find(t => t.id === target.group?.sourceId);
        return groupDetails(source, target, request.row, request.start);
      }
      case "previewGroup": {
        try {
          const { table, errors, count } = wb.buildGroup(request.spec, undefined, true);
          const columns = table.readRows(0, 5);
          const rows = columns[0]!.map((_, index) => columns.map(values => values[index]!));
          return { ok: true, headers: table.columns.map(c => c.meta.name), rows, count, errors };
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : msg.group.invalid };
        }
      }
      case "applyGroup": {
        const result = wb.applyGroup(request.spec, request.targetId);
        return { ...result, workbook: wb.info() };
      }
      case "detachGroup":
        wb.detachGroup(request.tableId);
        return { workbook: wb.info() };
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
            cancelFind();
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
            return { ok: false, message: msg.debug.offline };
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
          return { ok: false, message: e instanceof Error ? e.message : msg.bookScripts.invalid };
        }
      }
      case "runMacro": {
        let failureLog = "";
        try {
          if (request.expectedMacros && JSON.stringify(request.expectedMacros) !== JSON.stringify(wb.scripts?.macros ?? [])) {
            return { ok: false, message: msg.debug.offline };
          }
          const source = "source" in request ? request.source : wb.scripts?.macros.find((m) => m.name === request.name)?.source;
          if (!source?.trim()) return { ok: false, message: msg.bookScripts.missing };
          const { runMacro } = await import("../macro/runtime");
          const copy = wb.macroCopy();
          let changed = false;
          const debug = request.debug;
          // 通常の操作は順番待ちのまま、再開と中止だけを専用ポートで受け取る。
          const pause = (state: MacroPause) => new Promise<MacroResume>((resolve) => {
            debug!.port.onmessage = ({ data }) => resolve(data === "over" || data === "into" || data === "out" ? data : data === true);
            debug!.port.postMessage(state);
          });
          const log = await runMacro(copy, source, () => { changed = true; }, debug && { ...debug, pause },
            (text) => { failureLog = text; }, request.entry);
          if (changed && request.mode === "workbook") wb.applyMacro(copy);
          return { ok: true, workbook: wb.info(), log };
        } catch (e) {
          return { ok: false, log: failureLog, message: e instanceof Error ? e.message : msg.bookScripts.invalid };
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
        return copyTable(wb, request.tableId, onProgress);
      case "pasteTable":
        return pasteTable(wb, request.afterTableId, request.html, request.text, request.truncateLongText, onProgress, signal, request.inferChoices);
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
        cancelFind();
        return {};
      case "replaceCell":
        return replaceCell(request.tableId, request.row, request.col, request.query, request.replacement);
      case "previewReplaceAll":
      case "replaceAll":
        return replaceAll(request.tableId, request.query, request.replacement, onProgress, signal, request.type === "previewReplaceAll");
      case "previewFilter": {
        const table = wb.table(request.tableId);
        try {
          const shown = await filterRows(table, request.filters ?? table.filters, request.groups, defaultContext(),
            { shouldStop: () => !!signal?.aborted, pause: yieldToEvents, onProgress }, validationRunner);
          if (!shown || signal?.aborted) return cancelled();
          let count = 0;
          for (const mark of shown) count += mark;
          return { ok: true, count };
        } catch (e) {
          if (e instanceof FilterError) return { ok: false, message: e.message };
          throw e;
        }
      }
      case "applyFilter":
        return applyFilter(request.tableId, request.filters ?? wb.table(request.tableId).filters, onProgress, signal, request.groups);
      case "setSavedFilters":
        wb.setSavedFilters(request.tableId, request.savedFilters);
        return { workbook: wb.info() };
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
            const info = result.workbook.tables[i]!;
            if (info.filter && table.touched.size) {
              info.filter.stale = await countRegexStale(table, defaultContext(), validationRunner) ?? info.filter.stale;
              info.filter.outdated = table.filterOutdated;
            }
            if ((request.type === "setCell" || request.type === "pasteCells") && request.tableId === table.id && info.dataRows) {
              const issues = cachedColumnIssues(table);
              const duplicates = cachedDuplicateColumns(table);
              if (duplicates.length || Object.keys(issues).length) info.cachedChecks = { issues, duplicates };
            }
            // 集計表は更新時も新しい Table になる。保存済みの表を開いた場合と区別する。
            const fitGroup = request.type === "applyGroup" && "tableId" in result && result.tableId === table.id;
            const columns = editedWidths.track(table, info, fitGroup);
            if (columns.length) fitSamples.push({ tableIndex: i, columns });
          }
          if (fitSamples.length) return { id: request.id, kind: "result", result, fitSamples };
        }
        return { id: request.id, kind: "result", result };
      } catch (error) {
        if (signal?.aborted && error === signal.reason) {
          if (request.type === "applyFilter" || request.type === "setFilter" || request.type === "filterByCell" || request.type === "previewReplaceAll" || request.type === "replaceAll") {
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
