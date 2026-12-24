// ブックの保存・読み込みの手順（1か所の入口）。React には依存せず、画面とのやり取りは BookFilesUi の関数で行う。
// ブラウザごとの違い（手元のファイルに書けるか・ダウンロードか）は FileAccess（fileAccess.ts）が持つ。
// 保存の流れ：上書きの確かめ → ほかで書き換えられていないかの確かめ → 裏で保存（ヘッダーに「保存中… 45%」）。
// 保存中にもう一度頼まれたら、終わってから1回だけ続けて保存する。
// 開いている .bluut は見張り、外（マクロなど）で書き換えられたら読み直す（保存していない変更があれば知らせるだけ）。

import type { ColumnMeta } from "../../shared/schema";
import { locale, msg } from "../../shared/i18n";
import { nothingToSave, type CsvFileEncoding, type BookInfo, type FileFormat, type RenamedName, type SaveStatus, type WorkbookInfo } from "../../shared/protocol";
import { message } from "../appText";
import type { EngineClient, Progress } from "../engineClient";
import { FORMAT_LABELS, type FileVersion, FileWriteError, fileVersion, sameVersion, baseName, formatOfName, type OpenedFormat } from "./localFile";
import type { FileAccess, FileHandle, LocalFileAccess, OpenedFile } from "./fileAccess";
import { fetchSample, sampleFileName } from "./sample";

function selectedVersion(access: LocalFileAccess, handle: FileHandle): Promise<FileVersion | null> {
  return "id" in handle && handle.selectedVersion !== undefined
    ? Promise.resolve(handle.selectedVersion) : access.version(handle);
}

/** エンジンとのやり取り（単体テストでは偽物を渡す） */
export type BookEngine = Pick<EngineClient, "request">;

/**
 * 開いているブックの保存先のファイル。handle がないのは、選ぶ画面を使わずに開いたファイル（初めての保存で場所を選ぶ）。
 * overwriteChecked：Excel・CSV・TSV に上書きしてよいか、もう確かめた。font：開いた Excel のファイルの本文のフォント
 */
export type FileTarget = {
  handle: FileHandle | null;
  name: string;
  format: OpenedFormat | null;
  version: FileVersion | null;
  overwriteChecked: boolean;
  font: string | null;
};

/** 画面に出すための今の状態 */
export type BookFilesState = {
  csvSource?: (OpenedFile & { asCopy: boolean }) | null;
  /** 保存先のファイル（手元のファイルに保存できるブラウザだけ）。null は新しいブックか、保存先のないブック */
  target: FileTarget | null;
  /** 開いているブックを、このページでダウンロードして保存したか（保存先のないブックでも「保存済み」を出す） */
  downloaded: boolean;
  /** 裏で手元のファイルに保存しているところか */
  saving: boolean;
};

/** 保存していない変更があるときの答え */
export type UnsavedChoice = "save" | "discard" | "cancel";

/** 開いたブック */
export type OpenedBook = { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };

/** 確かめの窓。paragraphs は段落ごとの文 */
export type ConfirmAsk = { title: string; paragraphs: string[]; confirmLabel: string; danger?: boolean };

export type ImportMode = "separate" | "combine" | "withSource";

/** 画面とのやり取り */
export type BookFilesUi = {
  engine(): BookEngine | null;
  inferFileChoices(): boolean;
  book(): BookInfo;
  setBook(book: BookInfo): void;
  applyWorkbook(workbook: WorkbookInfo, activate?: string): void;
  /** 何も入っていないブックか（保存するものがない） */
  isBlank(): boolean;
  /** 入力確定後の最新の全テーブル。絞り込みで隠れた行の違反も含む */
  tables(): (Pick<WorkbookInfo["tables"][number], "violations" | "validationIncomplete" | "group" | "savedFilters" | "id" | "formulaErrors" | "revision"> & {
    columns?: Pick<ColumnMeta, "formula" | "summaryFormula" | "validation">[];
  })[];
  showReason(name: string, reason: string): void;
  /** 入力中のセルを確定する。型に合わなければ false */
  commitEdit(): Promise<boolean>;
  confirm(ask: ConfirmAsk): Promise<boolean>;
  /** 名前のないブックをダウンロードする前に名前を聞く。やめたら null */
  askBookName(): Promise<string | null>;
  /** ヘッダーに進み具合を出す */
  headerProgress(label: string, cancel?: () => void): { progress: Progress; done(): void };
  notice(text: string): void;
  error(text: string): void;
  /** 現在のブックの保存エラー。保存成功時は null で解除する。 */
  saveError(text: string | null): void;
  fail(e: unknown): void;
  /** 「ダウンロード」の形式のメニューを出す（手元のファイルに保存できないブラウザの「名前を付けて保存」） */
  openDownloadMenu(): void;
  /** 開いているテーブル（CSV・TSV のダウンロードに使う） */
  activeTableId(): string | null;

  // ---- 開く ----
  /** 保存していない変更があるか */
  hasUnsaved(): boolean;
  /** セルの確定直後でも Worker が最後に通知した状態を返す */
  saveStatus(): SaveStatus;
  /** 保存していない変更を「保存する／保存しない／キャンセル」のどれにするか聞く */
  askUnsaved(): Promise<UnsavedChoice>;
  /** セルに入力しているところか（まだ確定していない文字がある） */
  isEditing(): boolean;
  /** 入力中のセルや開いている窓があるか（外で変わったファイルの読み直しを、終わるまで待つ） */
  isInteracting(): boolean;
  /** 表の真ん中に進み具合を出している（ほかの読み込みなどの途中）か */
  isBusy(): boolean;
  /** 表の真ん中の進み具合（null で消す） */
  setBusy(busy: { label: string; loaded: number; total: number; cancel?: () => void } | null): void;
  /** ブックを切り替えている途中か（そのあいだは表への入力を受け付けない） */
  setSwitching(on: boolean): void;
  askImportMode(): Promise<ImportMode | null>;
  askEncoding(name: string, error: string | null, previous?: CsvFileEncoding): Promise<CsvFileEncoding | null>;
  /** 10万字を超えるセルを切り詰めて開くか聞く */
  askTruncate(title: string, message: string, confirmLabel: string): Promise<boolean>;
  fitWidth(meta: ColumnMeta, texts: readonly string[]): number;
  /** 開いたブックを表示する。keepView なら、開いていた表（名前で探す）・スクロールの位置・選んだセルをできるだけ残す（読み直し） */
  showBook(opened: OpenedBook, keepView?: boolean): void;
  /** CSV・Excel を開いたとき、表が描けるまでの時間を測り始める（startedAt は読み込みを始めた時刻） */
  measureLoad(tableId: string, startedAt: number): void;
  focusGrid(): void;
  /** 今のブックに残した履歴の数（保存の知らせに添える） */
  snapshotCount?(): number;
  hasConstants?(): boolean;
  /** 他形式への上書きでコードを失わないようにする */
  hasScripts?(): boolean;
};

/** 今の画面の言語で書き出す Excel 形式の本文のフォント（engine/io/excel/xlsx.ts の recommendedFont と同じ） */
export const recommendedFontName = () => (locale === "ja" ? "BIZ UDゴシック" : "Noto Sans Mono");
/** 元のファイルのフォントが、今の言語で書き出すフォントと同じか（同じなら「フォントを変えます」と知らせない） */
const isRecommendedFont = (name: string) =>
  locale === "ja" ? /^BIZ ?UD ?(ゴシック|Gothic)$/i.test(name.trim()) : /^Noto ?Sans ?Mono$/i.test(name.trim());

/** 終わったときの知らせに、Excel 形式に書き出すとき Excel の決まりに合わせて変えた名前の知らせを足す（なければそのまま） */
export function withRenamed(done: string, renamed: readonly RenamedName[]): string {
  if (renamed.length === 0) return done;
  const shown = renamed.slice(0, 3).map((r) => (r.kind === "sheet" ? msg.app.renamedSheet(r.from, r.to) : msg.app.renamedTable(r.from, r.to)));
  const more = renamed.length > 3 ? msg.app.renamedMore(renamed.length - 3) : "";
  return msg.app.sentences(done, msg.app.renamedNotice(shown.join(msg.app.listSeparator) + more));
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/** CSV・TSV（区切りは計算エンジンがファイル名と内容から決める） */
function isCsvFile(file: File): boolean {
  return /\.(csv|tsv|txt)$/i.test(file.name) || file.type === "text/csv" || file.type === "text/tab-separated-values";
}

/** Excel 形式（.xlsx・.xlsm・.xls） */
function isExcelFile(file: File): boolean {
  return /\.(xlsx|xlsm|xls)$/i.test(file.name);
}

/** 専用ファイル（.bluut） */
function isBluutFile(file: File): boolean {
  return /\.bluut$/i.test(file.name);
}

export class BookFiles {
  private state: BookFilesState = { target: null, downloaded: false, saving: false };
  private readonly listeners = new Set<() => void>();
  private bookGeneration = 0;
  /** 保存先の選択や順番待ちも含む、最後に受け付けた保存 */
  private savingRun: Promise<boolean> | null = null;
  /** 保存中にもう一度頼まれた保存（今の保存が終わってから1回だけ） */
  private queuedSave: Promise<boolean> | null = null;
  /** いちばん新しい保存で、書いているあいだの変更がファイルに入らずに残ったか */
  private changedWhileSaving = false;
  /** 外で変わっていないか確かめているところか（重ねて確かめない） */
  private checkingOutside = false;
  /** 保存していない変更があって読み直さなかった、外の変更の時刻（同じ変更で何度も知らせない） */
  private outsideNoticed: FileVersion | null = null;

  constructor(
    readonly access: FileAccess,
    private readonly ui: BookFilesUi,
  ) {}

  // ---- 画面に出す状態（React の useSyncExternalStore から読む） ----

  getState = (): BookFilesState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private releaseUnused(handle: FileHandle | null | undefined): void {
    if (handle && this.access.canWriteInPlace && handle !== this.state.target?.handle) this.access.release?.(handle);
  }

  private update(patch: Partial<BookFilesState>): void {
    const previous = this.state.target?.handle;
    this.state = { ...this.state, ...patch };
    this.releaseUnused(previous);
    for (const l of this.listeners) l();
  }

  /** 手元のファイルに直接保存できるか（Chrome・Edge） */
  get canWriteInPlace(): boolean {
    return this.access.canWriteInPlace;
  }
  /** 裏で保存しているところか（そのあいだはファイルを開かない） */
  get isSaving(): boolean {
    return this.savingRun !== null;
  }

  /** 別のブックを開いた。保存先を覚え直す（手元のファイルに保存できないブラウザでは覚えない） */
  bookOpened(target: FileTarget | null): void {
    this.bookGeneration++;
    this.changedWhileSaving = false;
    this.outsideNoticed = null;
    this.update({ csvSource: null, target: this.access.canWriteInPlace ? target : null, downloaded: false });
  }

  // ---- 開く ----

  /** 読み込み確定後は中止せず、今回読んだ列だけを調整する。 */
  private async fitImported(engine: BookEngine, label: string, workbook: WorkbookInfo, samples: string[][][], ids?: string[]) {
    this.ui.setBusy({ label, loaded: 0, total: 0 });
    try {
      const byId = new Map(workbook.tables.map(t => [t.id, t]));
      const tables = (ids ?? [...byId.keys()]).map((tableId, i) => ({
        tableId,
        widths: byId.get(tableId)!.columns.map((column, j) => ({
          columnId: column.id,
          width: this.ui.fitWidth(column, samples[i]![j]!),
        })),
      }));
      return (await engine.request({ type: "setImportWidths", tables })).workbook;
    } catch {
      // 取り込み済みの表は既定幅でも表示する。
      return workbook;
    }
  }

  /** 読み取り専用の入力として扱い、保存先・ブック名・既存の履歴を引き継ぐ。 */
  importFiles = async (files: File[]): Promise<void> => {
    const engine = this.ui.engine();
    if (!engine || !files.length || this.ui.isBusy()) return;
    if (this.isSaving) return this.ui.error(msg.app.saving);
    const generation = this.bookGeneration;
    const controller = new AbortController();
    const label = msg.commands.importFiles;
    const cancel = () => controller.abort();
    const progress: Progress = (loaded, total) => this.ui.setBusy({ label, loaded, total, cancel });
    if (!(await this.ui.commitEdit())) return this.ui.error(msg.app.invalidEditOpen);
    if (generation !== this.bookGeneration || this.ui.isBusy() || this.isSaving || this.ui.isInteracting()) return;
    this.ui.setSwitching(true);
    try {
      const mode = files.length > 1 ? await this.ui.askImportMode() : "separate";
      if (!mode || generation !== this.bookGeneration || controller.signal.aborted) return;
      const encodings: (CsvFileEncoding | null)[] = files.map(() => null);
      const request = {
        type: "importFiles" as const, files, encodings, afterTableId: this.ui.activeTableId(),
        inferChoices: this.ui.inferFileChoices(), truncateLongText: false,
        ...(mode !== "separate" && { combine: { source: mode === "withSource", textColumns: [] as string[] } }),
      };
      progress(0, 0);
      let result = await engine.request(request, progress, undefined, controller.signal);
      while (!result.ok && (result.needTruncate || result.encodingIndex !== undefined || result.textColumns)) {
        this.ui.setBusy(null);
        if (controller.signal.aborted) return;
        const index = result.encodingIndex;
        if (result.textColumns && request.combine) {
          if (!(await this.ui.confirm({ title: label, paragraphs: [result.message], confirmLabel: msg.commands.importFiles }))) return;
          request.combine.textColumns = result.textColumns;
        } else if (index !== undefined) {
          const choice = await this.ui.askEncoding(files[index]!.name, result.encodingError ? result.message : null,
            encodings[index] ?? undefined);
          if (!choice) return;
          encodings[index] = choice;
        } else {
          if (!(await this.ui.askTruncate(label, result.message, msg.app.truncateOpen))) return;
          request.truncateLongText = true;
        }
        progress(0, 0);
        result = await engine.request(request, progress, undefined, controller.signal);
      }
      if (!result.ok) {
        if (!controller.signal.aborted) this.ui.error(result.message);
        return;
      }
      const workbook = await this.fitImported(engine, label, result.workbook, result.widthSamples, result.tableIds);
      this.ui.applyWorkbook(workbook, result.tableIds[0]);
      if (result.notice) this.ui.notice(result.notice);
      this.ui.focusGrid();
    } catch (e) {
      if (!isAbort(e)) this.ui.fail(e);
    } finally {
      this.ui.setSwitching(false);
      this.ui.setBusy(null);
    }
  };

  /** 「開く」。手元のファイルに保存できるなら、選ぶ画面からファイルの場所ごと受け取る（あとで上書きできるように） */
  chooseToOpen = async (): Promise<void> => {
    if (this.isSaving) {
      this.ui.error(msg.app.saving);
      return;
    }
    try {
      const picked = await this.access.pickToOpen();
      if (picked) await this.open(picked);
    } catch (e) {
      this.ui.fail(e);
    }
  };

  /**
   * インストールしたアプリで .bluut・CSV・TSV・Excel をダブルクリックして開いたファイルを受け取り始める（エンジンの準備ができてから1回だけ呼ぶ）。
   * manifest の launch_handler を navigate-new にしてあるので、ダブルクリックのたびに新しい窓で開く
   */
  listenLaunch(): void {
    void this.access.onLaunch((file) => void this.open(file))?.catch((e) => this.ui.fail(e));
  }

  /**
   * 紹介ページまたはリボンで選んだサンプルを取得する。リボンからは保存先のないコピーとして開く。
   * 取ってくるあいだも、表の真ん中に進み具合を出す。取ってこられなければ、理由とダウンロードの道を知らせる
   */
  openSample = async (path: string, base: string, asCopy = false): Promise<void> => {
    if (!this.ui.engine() || this.ui.isBusy()) return;
    const label = msg.app.opening(sampleFileName(path));
    this.ui.setBusy({ label, loaded: 0, total: 0 });
    let file: File | null;
    try {
      file = await fetchSample(path, base, (loaded, total) => this.ui.setBusy({ label, loaded, total }));
    } finally {
      this.ui.setBusy(null);
    }
    if (!file) {
      this.ui.error(msg.app.sampleUnavailable);
      return;
    }
    await this.openPicked({ file, handle: null }, asCopy);
  };

  /** ドロップされたファイルを開く。「開く」から選んだときと同じく、新しいブックとして開く（開けないファイルは理由を出して断る） */
  openDropped = async (data: DataTransfer): Promise<void> => {
    try {
      const dropped = await this.access.fromDrop(data);
      if (dropped) await this.open(dropped);
    } catch (e) {
      this.ui.fail(e);
    }
  };

  /**
   * ファイルを新しいブックとして開く（「開く」・ドラッグ＆ドロップ・隠したファイル選択の欄）。
   * CSV・TSV の型は値から推測し、確かめる画面は出さない（違っていれば「列の設定」で直してもらう）
   */
  open = async (picked: OpenedFile): Promise<void> => {
    try {
      await this.openPicked(picked);
    } finally {
      this.releaseUnused(picked.handle);
    }
  };

  dismissEncoding = () => this.update({ csvSource: null });

  chooseEncoding = async () => {
    const source = this.state.csvSource;
    if (!source || this.isSaving || this.ui.isBusy()) return;
    const encoding = await this.ui.askEncoding(source.file.name, null);
    if (encoding && this.state.csvSource === source) await this.openPicked(source, source.asCopy, encoding);
  };

  private async openPicked({ file, handle }: OpenedFile, asCopy = false, encoding?: CsvFileEncoding): Promise<void> {
    const engine = this.ui.engine();
    if (!engine || this.ui.isBusy()) return;
    if (this.isSaving) {
      this.ui.error(msg.app.saving);
      return;
    }
    const excel = isExcelFile(file);
    const csv = !excel && isCsvFile(file);
    if (!csv && !excel && !isBluutFile(file)) {
      this.ui.error(/\.xlsb$/i.test(file.name) ? msg.app.cannotOpenXlsb(file.name) : msg.app.cannotOpen(file.name));
      return;
    }
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditOpen);
      return;
    }
    this.ui.setSwitching(true);
    // 文字化けした内容で元のファイルを上書きしないよう、開き直すときは保存を勧めない。
    const proceed = encoding
      ? !this.ui.hasUnsaved() || await this.ui.confirm({
          title: msg.app.openTitle(file.name), paragraphs: [msg.io.discardForEncoding],
          confirmLabel: msg.io.reopen, danger: true,
        })
      : await this.confirmDiscard();
    if (!proceed || (encoding && this.state.csvSource?.file !== file)) {
      this.ui.setSwitching(false);
      return;
    }
    await this.load(file, handle, csv ? "openCsv" : excel ? "openExcel" : null, { asCopy, encoding });
  }

  /**
   * ファイルを読んで表示する（開く・読み直し）。kind が null なら .bluut。
   * reload なら、開いていた表・スクロールの位置・選んだセルを残し、真ん中の進み具合は出さない（1手ずつ書き戻すマクロで、画面がちらつかないように）
   */
  private async load(file: File, handle: FileHandle | null, kind: "openCsv" | "openExcel" | null,
    { reload = false, asCopy = false, encoding }: { reload?: boolean; asCopy?: boolean; encoding?: CsvFileEncoding | undefined } = {},
  ): Promise<void> {
    const engine = this.ui.engine();
    if (!engine) {
      this.ui.setSwitching(false);
      return;
    }
    // 開くときは open が先に切り替え中にしてある
    if (reload) this.ui.setSwitching(true);
    const startedAt = performance.now();
    const label = msg.app.opening(file.name);
    const header = reload ? this.ui.headerProgress(msg.app.reloading(file.name)) : null;
    const controller = reload ? null : new AbortController();
    const cancel = () => controller?.abort();
    const onProgress: Progress = header ? header.progress : (loaded, total) => this.ui.setBusy({ label, loaded, total, cancel });
    if (!reload) onProgress(0, 0);
    try {
      const request = { file, fileName: file.name, ...(kind && { inferChoices: this.ui.inferFileChoices() }) };
      const read = async (truncateLongText = false) => kind
        ? engine.request({ type: kind, ...request, ...(encoding && { encoding }), ...(truncateLongText && { truncateLongText }) },
          onProgress, undefined, controller?.signal)
        : { notice: null, ...(await engine.request({ type: "openFile", ...request }, onProgress, undefined, controller?.signal)) };
      let r = await read();
      while (!r.ok) {
        if (controller?.signal.aborted) return;
        this.ui.setBusy(null);
        if ("encodingError" in r && r.encodingError) {
          const next = await this.ui.askEncoding(file.name, r.message, encoding);
          if (!next) return;
          encoding = next;
          onProgress(0, 0);
          r = await read();
        } else if ("needTruncate" in r && r.needTruncate) {
          if (!(await this.ui.askTruncate(msg.app.openTitle(file.name), r.message, msg.app.truncateOpen))) return;
          onProgress(0, 0);
          r = await read(true);
          break;
        } else break;
      }
      if (!r.ok) {
        if (!controller?.signal.aborted) this.ui.error(r.message);
        return;
      }
      if ("widthSamples" in r) {
        r.workbook = await this.fitImported(engine, label, r.workbook, r.widthSamples);
      }
      // 手元のファイルに保存できるなら、開いたファイルを保存先として覚える（選ぶ画面を使わずに開いたときは、初めの保存で場所を選ぶ）
      this.bookOpened(asCopy ? null : {
        handle,
        name: file.name,
        format: formatOfName(file.name),
        version: handle ? fileVersion(file) : null,
        overwriteChecked: false,
        font: "font" in r && typeof r.font === "string" ? r.font : null,
      });
      if ("inferredShiftJis" in r && r.inferredShiftJis) this.update({ csvSource: { file, handle, asCopy } });
      this.ui.showBook(r, reload);
      // 読み込みを始めてから、表が描けるまでを測る
      if (kind && r.activeTableId) this.ui.measureLoad(r.activeTableId, startedAt);
      if (reload) this.ui.notice(msg.app.reloadedOutside(file.name));
      else if (r.notice) this.ui.notice(r.notice);
      if (!reload) this.ui.focusGrid();
    } catch (e) {
      if (reload || !isAbort(e)) this.ui.fail(e);
    } finally {
      this.ui.setSwitching(false);
      header?.done();
      if (!reload) this.ui.setBusy(null);
    }
  }

  // ---- 外で変わったファイルの読み直し ----

  /**
   * 開いている .bluut が外（マクロなど）で書き換えられていないか、1回確かめる。変わっていれば読み直す。
   * 保存していない変更があれば読み直さず、1回だけ知らせる（保存すると外の変更は消える。「保存」のときにも確かめる）。
   * 保存・読み込み・入力の途中なら、何もしない（次に確かめるときにまた見る）
   */
  checkOutside = async (): Promise<void> => {
    const target = this.state.target;
    if (!this.access.canWriteInPlace || !target?.handle || target.format !== "bluut" || target.version === null) return;
    if (this.checkingOutside || this.isSaving || this.ui.isBusy() || this.ui.isInteracting()) return;
    this.checkingOutside = true;
    try {
      const file = await this.access.read(target.handle, target.version);
      // 確かめているあいだに、別のブックを開いたり保存したりしたら、やめる
      if (!file || sameVersion(file, target.version) || this.state.target !== target || this.isSaving || this.ui.isBusy() || this.ui.isInteracting()) return;
      // 同じ変更は1回だけ扱う（知らせたもの・読み直しに失敗したものを、確かめるたびに繰り返さない）
      if (sameVersion(this.outsideNoticed, file)) return;
      this.outsideNoticed = fileVersion(file);
      if (this.ui.hasUnsaved()) {
        this.ui.notice(msg.app.changedOutsideUnsaved(file.name));
        return;
      }
      await this.load(file, target.handle, null, { reload: true });
    } catch (e) {
      this.ui.fail(e);
    } finally {
      this.checkingOutside = false;
    }
  };

  /**
   * 開いている .bluut の見張りを始める。intervalMs ごとに確かめ、タブが隠れているあいだは確かめない（戻ったときにすぐ確かめる）。
   * FileSystemObserver のあるブラウザでは、変わったときにもすぐ確かめる。止める関数を返す
   */
  watchOutside(intervalMs = 500): () => void {
    if (!this.access.canWriteInPlace) return () => undefined;
    const check = () => {
      if (document.visibilityState === "visible") void this.checkOutside();
    };
    const timer = setInterval(check, intervalMs);
    document.addEventListener("visibilitychange", check);
    const stopObserver = this.observe(check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      stopObserver();
    };
  }

  /** FileSystemObserver（Chrome の新しいバージョン）で、開いているファイルの変更を受け取る。ないブラウザでは何もしない */
  private observe(onChange: () => void): () => void {
    type Observer = { observe(handle: FileSystemHandle): Promise<void>; disconnect(): void };
    const Ctor = (globalThis as unknown as { FileSystemObserver?: new (callback: () => void) => Observer }).FileSystemObserver;
    if (!Ctor) return () => undefined;
    const observer = new Ctor(onChange);
    let watched: FileSystemFileHandle | null = null;
    const follow = () => {
      const handle = this.state.target?.format === "bluut" ? (this.state.target.handle ?? null) : null;
      if (handle && "id" in handle) return;
      if (handle === watched) return;
      observer.disconnect();
      watched = handle;
      if (handle) void observer.observe(handle).catch(() => undefined);
    };
    follow();
    const off = this.subscribe(follow);
    return () => {
      off();
      observer.disconnect();
    };
  }

  /**
   * 保存していない変更があれば「保存する／保存しない／キャンセル」を聞く（ファイルを開く前・読み込み直す前）。
   * 続けてよければ true（キャンセル・保存できなかったとき・保存しているあいだの変更が残っているときは false）
   */
  confirmDiscard = async (): Promise<boolean> => {
    if (!this.ui.hasUnsaved()) return true;
    const choice = await this.ui.askUnsaved();
    if (choice === "cancel") return false;
    if (choice === "discard") return true;
    if (!(await this.save())) return false;
    // 保存しているあいだの変更は、ファイルに入っていない。続けると消えるので、やめて知らせる
    if (!this.changedWhileSaving && !this.ui.isEditing()) return true;
    this.ui.saveError(msg.app.changedWhileSaving);
    return false;
  };

  // ---- 保存 ----

  private validationWarnings(): string[] {
    let count = 0;
    let incomplete = false;
    for (const table of this.ui.tables()) {
      if (table.validationIncomplete) incomplete = true;
      if (table.violations) {
        for (const n of Object.values(table.violations)) count += n;
      }
    }
    const paragraphs = [];
    if (count) paragraphs.push(msg.validation.saveWarning(count));
    if (incomplete) paragraphs.push(msg.validation.incomplete);
    return paragraphs;
  }

  private confirmValidation(): boolean | Promise<boolean> {
    const paragraphs = this.validationWarnings();
    return !paragraphs.length || this.ui.confirm({ title: msg.validation.violations, paragraphs, confirmLabel: msg.validation.saveAnyway });
  }

  private hasFormulaErrors(): boolean {
    return this.ui.tables().some(t => t.formulaErrors && Object.values(t.formulaErrors).some(n => n > 0));
  }

  /** 複数の列にエラーがある行は重複させず、空行の除去も書き出しと同じ条件で行う。 */
  private async formulaWarning(engine: BookEngine, tableId?: string): Promise<string | null> {
    const { count } = await engine.request({ type: "exportErrorRows", ...(tableId !== undefined && { tableId }) });
    return count ? msg.validation.formulaExport(count.toLocaleString("en-US")) : null;
  }

  /** 確認待ち中の変更に、古い件数に対する許可を流用しない。 */
  private exportGuard() {
    const generation = this.bookGeneration;
    const revisions = this.ui.tables().map(t => [t.id, t.revision] as const);
    return () => {
      const tables = this.ui.tables();
      return generation === this.bookGeneration && tables.length === revisions.length &&
        tables.every((t, index) => t.id === revisions[index]![0] && t.revision === revisions[index]![1]);
    };
  }

  /** 保存する。手元のファイルに保存できるなら、開いたファイルに上書きする（新しいブックなら保存先を聞く）。保存できたら true */
  save = (): Promise<boolean> => this.enqueueSave(false);

  /** 保存先選択・確認も含めて順に処理する。別名保存をまたいで通常保存をまとめない。 */
  private enqueueSave(asNew: boolean): Promise<boolean> {
    // 取り込み中は画面の表数が古い。ショートカットからもその状態で保存形式を決めない。
    if (!this.ui.engine() || this.ui.isBusy()) return Promise.resolve(false);
    const previous = this.savingRun;
    if (!asNew && previous && previous === this.queuedSave) return previous;
    const generation = this.bookGeneration;
    const start = async (ok: boolean) => {
      if (this.queuedSave === run) this.queuedSave = null;
      // 別名保存を取り消した直後に、待機中の保存で元ファイルを上書きしない。
      if ((!ok && !asNew) || generation !== this.bookGeneration) return false;
      return this.saveNow(asNew, generation);
    };
    const run: Promise<boolean> = (previous ?? Promise.resolve(true)).then(start, () => start(false)).finally(() => {
      if (this.savingRun === run) {
        this.savingRun = null;
        if (this.state.saving) this.update({ saving: false });
      }
    });
    this.savingRun = run;
    this.queuedSave = previous && !asNew ? run : null;
    return run;
  }

  private async saveNow(asNew: boolean, generation: number): Promise<boolean> {
    // 入力中のセルは先に確定する。型に合わなければ保存しない
    if (!(await this.ui.commitEdit())) {
      this.ui.saveError(msg.app.invalidEditSave);
      return false;
    }
    if (this.ui.isBlank()) {
      this.ui.showReason(asNew ? msg.commands.saveAs : msg.commands.save, nothingToSave());
      return false;
    }
    if (generation !== this.bookGeneration) return false;
    const target = this.state.target;
    // 入力確定後の状態で判断する。別形式への保存が必要な .xls・.xlsm は従来どおり保存先を尋ねる。
    if (!asNew && target?.handle && target.format !== null && target.format !== "xls") {
      const status = this.ui.saveStatus();
      if (status === "saved" || (status === "viewUnsaved" && target.format !== "bluut")) {
        this.changedWhileSaving = false;
        return true;
      }
    }
    // 数式エラーは形式決定後にほかの警告とまとめ、通常の入力規則違反は保存先の選択前に確認する。
    if ((!this.access.canWriteInPlace || !this.hasFormulaErrors()) && !(await this.confirmValidation())) return false;
    if (generation !== this.bookGeneration) return false;
    if (!this.access.canWriteInPlace) return this.downloadBook();
    if (asNew || this.needsBookFormat()) return this.saveAsFile();
    if (this.ui.hasScripts?.() && target?.format !== "bluut") return this.saveAsFile();
    // 開いたファイルに上書きする（.xls・.xlsm には書けないので、保存先を選んでもらう）
    if (target?.handle && target.format !== null && target.format !== "xls") return this.writeBook({ ...target, handle: target.handle, format: target.format }, false);
    return this.saveAsFile();
  }

  /** 「名前を付けて保存」。場所・名前・形式を選んで保存する。手元のファイルに保存できないブラウザでは、ダウンロードの形式を選ぶ */
  saveAs = async (): Promise<boolean> => {
    if (!this.ui.engine()) return false;
    if (!this.access.canWriteInPlace) {
      this.ui.openDownloadMenu();
      return false;
    }
    return this.enqueueSave(true);
  };

  private settingsWarnings(format: FileFormat): string[] {
    if (format === "bluut") return [];
    const tables = this.ui.tables().filter(t => format === "xlsx" || t.id === this.ui.activeTableId());
    const paragraphs: string[] = [];
    if (tables.some(t => t.group)) paragraphs.push(msg.group.loss);
    if (tables.some(t => t.savedFilters?.length)) paragraphs.push(msg.filter.presetLoss);
    return paragraphs;
  }

  /** 選んだ形式でファイルを作り、ダウンロードする。CSV・TSV は開いているテーブルだけ */
  download = async (format: FileFormat): Promise<void> => {
    const engine = this.ui.engine();
    if (!engine) return;
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditDownload);
      return;
    }
    if (format === "bluut" && !(await this.confirmValidation())) return;
    const tableId = this.ui.activeTableId();
    const table = format === "csv" || format === "tsv";
    if (table && !tableId) {
      this.ui.error(msg.app.noTableFor(format.toUpperCase()));
      return;
    }
    const current = this.exportGuard();
    const paragraphs = this.settingsWarnings(format);
    if (format !== "bluut" && this.hasFormulaErrors()) {
      try {
        const warning = await this.formulaWarning(engine, table ? tableId! : undefined);
        if (!current()) return;
        if (warning) paragraphs.push(warning);
      } catch (e) {
        this.ui.fail(e);
        return;
      }
    }
    if (paragraphs.length && !(await this.ui.confirm({ title: FORMAT_LABELS[format], paragraphs, confirmLabel: msg.commands.download }))) return;
    if (!current()) return;
    // ブック全体のファイルは、ブックの名前がファイルの名前になる（CSV・TSV はテーブルの名前）
    if (!table && !(await this.ensureBookName())) return;
    if (!current()) return;
    // 表の真ん中には出さず、ヘッダーに「書き出し中… 45%」と出す（ブックのダウンロードは「保存中…」）
    const controller = new AbortController();
    const label = table || format === "xlsx" ? msg.app.exportingProgress : msg.app.savingProgress;
    const busyView = this.ui.headerProgress(label, () => controller.abort());
    try {
      const onProgress = busyView.progress;
      let renamed: RenamedName[] = [];
      let r;
      if (table && tableId) {
        r = await engine.request({ type: "exportCsv", tableId, delimiter: format === "tsv" ? "\t" : "," }, onProgress, undefined, controller.signal);
      } else if (format === "xlsx") {
        r = await engine.request({ type: "exportXlsx" }, onProgress, undefined, controller.signal);
        if (r.ok) renamed = r.renamed;
      } else {
        r = await engine.request({ type: "saveFile" }, onProgress, undefined, controller.signal);
      }
      controller.signal.throwIfAborted();
      if (!r.ok) {
        this.ui.error(r.message);
        return;
      }
      this.access.download(r.file, r.fileName);
      this.ui.notice(withRenamed(msg.app.downloaded(r.fileName), renamed));
    } catch (e) {
      if (!isAbort(e)) this.ui.fail(e);
    } finally {
      busyView.done();
    }
  };

  /** 履歴の1つの時点を、別のブックとして保存する。今のブックの保存先と保存済みの印は変えない */
  saveSnapshotAs = (snapshotNumber: number): Promise<boolean> =>
    this.saveExtraFile("snapshot", msg.snapshotDialog.fileName(this.ui.book().name, snapshotNumber), (engine) => engine.request({ type: "snapshotFile", snapshotNumber }));

  /** 現在の内容だけを、履歴を含めずに別のファイルに保存する。今のブックの保存先と保存済みの印は変えない */
  saveCopyWithoutHistory = (): Promise<boolean> =>
    this.saveExtraFile("current", this.ui.book().name, (engine, onProgress) => engine.request({ type: "copyWithoutHistory" }, onProgress));

  /**
   * 今のブックとは別の .bluut を作って保存する。手元のファイルに保存できるブラウザでは、先に保存先を選ぶ
   * （保存データを生成してからだと、ブラウザが「押した直後」と見なさず、保存先の選択ダイアログを出せないことがあるため）。できなければダウンロードする
   */
  private async saveExtraFile(
    source: "current" | "snapshot",
    suggested: string,
    make: (engine: BookEngine, onProgress: Progress) => Promise<{ ok: true; file: Blob; fileName: string } | { ok: false; message: string }>,
  ): Promise<boolean> {
    const engine = this.ui.engine();
    if (!engine) return false;
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditSave);
      return false;
    }
    if (source === "current" && !(await this.confirmValidation())) return false;
    const access = this.access;
    let handle: FileHandle | null = null;
    let busyView: ReturnType<BookFilesUi["headerProgress"]> | undefined;
    try {
      let checkDestination: (() => Promise<FileVersion | null | false>) | undefined;
      if (access.canWriteInPlace) {
        handle = await access.pickToSave(`${suggested}.bluut`, "bluut");
        if (!handle) return false;
        if (formatOfName(handle.name) !== "bluut") {
          this.ui.error(msg.app.badExtension(handle.name));
          return false;
        }
        checkDestination = this.destinationCheck(access, handle, await selectedVersion(access, handle));
      }
      busyView = this.ui.headerProgress(msg.app.savingProgress);
      const r = await make(engine, busyView.progress);
      if (!r.ok) {
        this.ui.error(r.message);
        return false;
      }
      if (handle && access.canWriteInPlace) {
        if (!checkDestination) return false;
        const checked = await checkDestination();
        if (checked === false) return false;
        await access.write(handle, r.file, checked);
        this.ui.notice(msg.app.savedTo(handle.name));
      } else {
        this.access.download(r.file, r.fileName);
        this.ui.notice(msg.app.downloaded(r.fileName));
      }
      return true;
    } catch (e) {
      if (e instanceof FileWriteError) this.ui.error(e.message);
      else this.ui.fail(e);
      return false;
    } finally {
      this.releaseUnused(handle);
      busyView?.done();
    }
  }

  private async discardSave(engine: BookEngine, revision: number): Promise<void> {
    // 通信障害で解放を通知できない場合も元の保存エラーは残す。次の保存・ブック切替でも解放する。
    await engine.request({ type: "discardSave", revision }).catch(() => {});
  }

  /** エンジンに保存の成功を知らせ、画面の空行・空列が消えたら表にも反映する */
  private async markFileSaved(engine: BookEngine, revision: number, name: string): Promise<void> {
    const generation = this.bookGeneration;
    const keepBlanks = this.ui.isEditing();
    const done = await engine.request({ type: "fileSaved", revision, name, keepBlanks });
    if (generation !== this.bookGeneration) return;
    this.ui.saveError(null);
    this.changedWhileSaving = !done.saved;
    this.ui.setBook(done.book);
    if (done.workbook) this.ui.applyWorkbook(done.workbook);
  }

  /** 保存できたときの知らせ。履歴があれば、その件数も添える */
  private savedNotice(text: string): string {
    const count = this.ui.snapshotCount?.() ?? 0;
    return count > 0 ? msg.app.sentences(text, msg.snapshotDialog.savedWithHistory(count)) : text;
  }

  /**
   * ブックに名前が付いていなければ、ダウンロードの前に名前を聞いて付ける（ファイルの名前になり、ヘッダーにも出す）。
   * 名前を付けずにやめたら false
   */
  private async ensureBookName(): Promise<boolean> {
    const engine = this.ui.engine();
    if (!engine) return false;
    if (this.ui.book().named) return true;
    const name = await this.ui.askBookName();
    if (name === null) return false;
    const r = await engine.request({ type: "setBookName", name });
    this.ui.setBook(r.book);
    return r.book.named;
  }

  /**
   * 手元のファイルに保存できないブラウザ（Safari・Firefox）の保存：Bluut 形式（.bluut）のファイルをダウンロードする。
   * ダウンロードできたかはページからは分からないので、作って渡せたら保存済みにする（決めた作り。2026-12-11）。
   * 保存済みにしないと、ダウンロードできたあとも閉じるたびに聞き続けることになるため。
   * 代わりに、知らせでブラウザのダウンロードの一覧を確かめるよう伝える
   */
  private async downloadBook(): Promise<boolean> {
    const engine = this.ui.engine();
    if (!engine) return false;
    if (!(await this.ensureBookName())) return false;
    let pending: number | undefined;
    const busyView = this.ui.headerProgress(msg.app.savingProgress);
    try {
      const r = await engine.request({ type: "fileContent", format: "bluut" }, busyView.progress);
      if (!r.ok) {
        this.ui.saveError(r.message);
        return false;
      }
      pending = r.revision;
      this.access.download(r.file, r.fileName);
      await this.markFileSaved(engine, r.revision, this.ui.book().name);
      pending = undefined;
      this.update({ downloaded: true });
      this.ui.notice(this.savedNotice(withRenamed(msg.app.savedByDownload(r.fileName), r.renamed)));
      return true;
    } catch (e) {
      this.ui.saveError(message(e));
      return false;
    } finally {
      if (pending !== undefined) await this.discardSave(engine, pending);
      busyView.done();
    }
  }

  /** 保存時だけ列定義を調べる。絞り込みの状態や表示行数には依存しない。 */
  private bookOnlyItems(): string[] {
    const items: string[] = [];
    if (this.ui.snapshotCount?.()) items.push(msg.snapshotDialog.listTitle);
    if (this.ui.hasConstants?.()) items.push(msg.app.constants);
    const tables = this.ui.tables();
    if (tables.some(t => t.columns?.some(c => c.formula !== undefined || c.summaryFormula !== undefined))) items.push(msg.columnPanel.formula);
    if (tables.some(t => t.columns?.some(c => c.validation))) items.push(msg.validation.title);
    return items;
  }

  /** 元の形式ではブックの内容を保持できない場合に保存先を選び直す。 */
  private needsBookFormat(): boolean {
    if (this.state.target?.format === "bluut") return false;
    if (this.bookOnlyItems().length || this.ui.tables().some(t => t.group || t.savedFilters?.length)) return true;
    const format = this.state.target?.format;
    return (format === "csv" || format === "tsv") && this.ui.tables().length > 1;
  }

  private async saveAsFile(): Promise<boolean> {
    const access = this.access;
    if (!access.canWriteInPlace) return false;
    const generation = this.bookGeneration;
    const current = this.state.target?.format ?? null;
    const preferred: FileFormat = this.ui.hasScripts?.() || this.needsBookFormat() || current === null ? "bluut" : current === "xls" ? "xlsx" : current;
    let handle: FileHandle | null = null;
    try {
      handle = await access.pickToSave(`${this.ui.book().name}.${preferred}`, preferred);
      if (!handle) return false;
      const format = formatOfName(handle.name);
      if (format === null || format === "xls") {
        this.ui.saveError(msg.app.badExtension(handle.name));
        return false;
      }
      if (this.ui.hasScripts?.() && format !== "bluut") {
        this.ui.saveError(msg.scripts.saveFormat);
        return false;
      }
      // 形式の確認中に別のアプリが同名ファイルを作る場合もある。保存先を選んだ時点を基準にする。
      const version = await selectedVersion(access, handle);
      if (generation !== this.bookGeneration) return false;
      return await this.writeBook({ handle, name: handle.name, format, version, overwriteChecked: true, font: this.state.target?.font ?? null }, true);
    } catch (e) {
      this.ui.saveError(message(e));
      return false;
    } finally {
      this.releaseUnused(handle);
    }
  }

  /** 同じ保存操作の中で、最後に確認した状態を保持する。 */
  private destinationCheck(access: LocalFileAccess, handle: FileHandle, checked: FileVersion | null) {
    const generation = this.bookGeneration;
    return async (ask?: ConfirmAsk): Promise<FileVersion | null | false> => {
      for (;;) {
        let now: FileVersion | null;
        try {
          now = await access.version(handle);
        } catch (error) {
          this.ui.saveError(message(error));
          return false;
        }
        if (generation !== this.bookGeneration) return false;
        const changed = now !== null && !sameVersion(now, checked);
        checked = now;
        if (!changed && !ask) return now;
        const ok = await this.ui.confirm(changed ? {
          title: msg.app.overwriteTitle(handle.name),
          paragraphs: [...(ask?.paragraphs ?? []), msg.app.changedOutside],
          confirmLabel: msg.app.overwrite,
          danger: true,
        } : ask!);
        ask = undefined;
        if (!ok || generation !== this.bookGeneration) return false;
        // 確認画面を開いている間の変更も見逃さない。
      }
    };
  }

  /**
   * 手元のファイルに保存する。isNew は「名前を付けて保存」で選んだばかりのファイル。
   * 開いたファイルに初めて上書きするとき（Excel・CSV・TSV）と、開いたあとにほかで書き換えられていたときは、先に確かめる
   */
  private async writeBook(target: FileTarget & { handle: FileHandle; format: FileFormat }, isNew: boolean): Promise<boolean> {
    const engine = this.ui.engine();
    const access = this.access;
    if (!engine || !access.canWriteInPlace) return false;
    const generation = this.bookGeneration;
    const { handle, format } = target;
    const current = this.exportGuard();
    const paragraphs = this.settingsWarnings(format);
    const omitted = format === "bluut" ? [] : this.bookOnlyItems();
    const copyOnly = omitted.length > 0 || paragraphs.length > 0;
    if (omitted.length) paragraphs.push(msg.app.bookOnly(omitted.join(msg.app.listSeparator)));
    if (isNew && (format === "csv" || format === "tsv")) {
      paragraphs.push(msg.app.overwriteText(FORMAT_LABELS[format]));
    } else if (!isNew && !target.overwriteChecked && format !== "bluut") {
      if (format === "xlsx") {
        paragraphs.push(msg.app.overwriteXlsx);
        if (target.font !== null && !isRecommendedFont(target.font)) paragraphs.push(msg.app.overwriteFont(target.font, recommendedFontName()));
      } else paragraphs.push(msg.app.overwriteText(FORMAT_LABELS[format]));
    }
    if (this.hasFormulaErrors()) {
      if (format !== "bluut") {
        try {
          const warning = await this.formulaWarning(engine);
          if (!current()) return false;
          if (warning) paragraphs.push(warning);
        } catch (e) {
          this.ui.saveError(message(e));
          return false;
        }
      }
      paragraphs.push(...this.validationWarnings());
    }
    const checkOutside = this.destinationCheck(access, handle, target.version);
    const ask = paragraphs.length ? {
      title: isNew ? (format === "csv" || format === "tsv" ? msg.app.saveTextTitle(target.name) : FORMAT_LABELS[format]) : msg.app.overwriteTitle(target.name),
      paragraphs,
      confirmLabel: isNew ? msg.commands.save : msg.app.overwrite,
    } : undefined;
    if (await checkOutside(ask) === false || !current()) return false;
    let pending: number | undefined;
    const busyView = this.ui.headerProgress(msg.app.savingProgress);
    this.update({ saving: true });
    try {
      // 保存内容は、ここで頼んだ時点のもの（このあとの入力は次の保存に入る）
      const r = await engine.request({ type: "fileContent", format }, busyView.progress);
      if (!r.ok) {
        this.ui.saveError(r.message);
        return false;
      }
      pending = r.revision;
      // 生成中に別のアプリが変更した場合は、直前の許可を使い回さない。
      const checked = await checkOutside();
      if (checked === false || generation !== this.bookGeneration) return false;
      const version = await access.write(handle, r.file, checked);
      if (generation !== this.bookGeneration) return false;
      // 書き出しでは保存先や保存の基準を変えず、自動復旧の記録も残す。
      // 閉じる前の「保存する」でも、ブック全体を保存するまでは先へ進まない。
      if (copyOnly) {
        this.ui.saveError(null);
        this.ui.notice(withRenamed(msg.app.exportedCopy(handle.name), r.renamed));
        return false;
      }
      await this.markFileSaved(engine, r.revision, baseName(handle.name));
      pending = undefined;
      if (generation !== this.bookGeneration) return false;
      // 続けて保存するときに、書き換えられたと見誤らないよう、すぐ覚え直す
      this.update({ csvSource: null, target: { handle, name: handle.name, format, version, overwriteChecked: true, font: format === "xlsx" ? recommendedFontName() : target.font } });
      this.ui.notice(format === "bluut" ? this.savedNotice(withRenamed(msg.app.savedTo(handle.name), r.renamed)) : withRenamed(msg.app.savedTo(handle.name), r.renamed));
      return true;
    } catch (e) {
      this.ui.saveError(message(e));
      return false;
    } finally {
      if (pending !== undefined) await this.discardSave(engine, pending);
      busyView.done();
    }
  }
}
