import { describe, expect, it } from "vitest";
import type { Progress } from "../engineClient";
import { FileWriteError } from "./localFile";
import { msg } from "../../shared/i18n";
import type { BookInfo, EngineRequestBody, FileFormat, SaveStatus } from "../../shared/protocol";
import { BookFiles, type BookEngine, type BookFilesUi, type ConfirmAsk, type FileTarget, type OpenedBook, type UnsavedChoice } from "./bookFiles";
import type { DownloadOnlyFileAccess, LocalFileAccess, OpenedFile } from "./fileAccess";

// 保存・読み込みの入口（BookFiles）の手順。エンジン・ブラウザ・画面は偽物にする

/** 偽物のファイルの場所（名前だけ使う） */
const handle = (name: string) => ({ name, kind: "file" }) as unknown as FileSystemFileHandle;

/** 偽物のエンジン。頼まれたものを覚え、決まった答えを返す */
function fakeEngine(initial: BookInfo = { name: "Book", named: false }) {
  const requests: EngineRequestBody[] = [];
  let book = initial;
  let revision = 0;
  /** fileContent を待たせる（保存中にもう一度頼まれたときを試す） */
  let hold: (() => Promise<void>) | null = null;
  /** 保存しているあいだに内容が変わったことにする */
  let changed = false;
  let widths = false;
  const engine: BookEngine = {
    request: (async (body: EngineRequestBody, progress?: Progress, _partial?: unknown, signal?: AbortSignal) => {
      requests.push(body);
      progress?.(1, 2);
      signal?.throwIfAborted();
      switch (body.type) {
        case "exportErrorRows":
          return { count: 2 };
        case "fileContent":
          if (hold) await hold();
          return { ok: true, file: new Blob(["x"]), fileName: `${book.name}.${body.format}`, revision: ++revision, renamed: [] };
        case "discardSave":
          return { ok: true };
        case "fileSaved":
          book = { name: body.name, named: true };
          return { ok: true, book, saved: !changed };
        case "setBookName":
          book = { name: body.name, named: true };
          return { book };
        case "copyWithoutHistory":
          return { ok: true, file: new Blob(["x"]), fileName: "コピー.bluut" };
        case "exportXlsx":
          return { ok: true, file: new Blob(["x"]), fileName: `${book.name}.xlsx`, renamed: [] };
        case "openFile":
        case "openCsv":
        case "openExcel": {
          if (body.file.size === 0) return { ok: false, message: `「${body.fileName}」を開けませんでした` };
          if (body.type !== "openFile" && body.file.size > 100 && !body.truncateLongText) return { ok: false, message: "長い", needTruncate: true };
          book = { name: body.fileName.replace(/\.[^.]*$/, ""), named: true };
          const opened = { ok: true, workbook: { tables: [], constants: [], undoLabel: null, redoLabel: null, blank: false }, activeTableId: "t1", book, notice: null };
          if (widths) return { ...opened, workbook: { ...opened.workbook, tables: [{ id: "t1", columns: [{ id: "c1", width: 120 }] }] }, widthSamples: [[["a"]]] };
          return body.type === "openExcel" ? { ...opened, font: "游ゴシック" } : opened;
        }
        case "setImportWidths": throw new Error("width");
        case "exportCsv":
          return { ok: true, file: new Blob(["x"]), fileName: `テーブル1.${body.delimiter === "\t" ? "tsv" : "csv"}` };
        default:
          throw new Error(`偽物のエンジンが知らない頼み：${body.type}`);
      }
    }) as BookEngine["request"],
  };
  return {
    engine,
    requests,
    types: () => requests.map((r) => r.type),
    withWidths: () => (widths = true),
    changeWhileSaving: (on: boolean) => (changed = on),
    holdContent() {
      let start!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => (start = resolve));
      const pending = new Promise<void>((resolve) => (release = resolve));
      hold = () => {
        hold = null;
        start();
        return pending;
      };
      return { started, release };
    },
  };
}

type Answers = {
  confirm?: boolean[];
  bookName?: (string | null)[];
  commitEdit?: boolean;
  blank?: boolean;
  hasScripts?: boolean;
  activeTableId?: string | null;
  saveStatus?: SaveStatus;
  unsaved?: boolean;
  unsavedChoice?: UnsavedChoice;
  truncate?: boolean;
  busy?: boolean;
  interacting?: boolean;
  editing?: boolean;
};

/** 偽物の画面。出したもの（確かめ・知らせ・誤り）を覚え、聞かれたら answers の順に答える */
function fakeUi(engine: BookEngine, answers: Answers = {}) {
  const confirms: ConfirmAsk[] = [];
  const notices: string[] = [];
  const errors: string[] = [];
  let book: BookInfo = { name: "Book", named: false };
  let askedName = 0;
  let downloadMenu = 0;
  const shown: OpenedBook[] = [];
  const keptViews: boolean[] = [];
  const switching: boolean[] = [];
  const truncateAsks: string[] = [];
  const measured: string[] = [];
  let askedUnsaved = 0;
  const confirmAnswers = [...(answers.confirm ?? [])];
  const nameAnswers = [...(answers.bookName ?? [])];
  const ui: BookFilesUi = {
    engine: () => engine,
    inferFileChoices: () => true,
    book: () => book,
    setBook: (b) => (book = b),
    applyWorkbook: () => {},
    isBlank: () => answers.blank ?? false,
    tables: () => [],
    hasScripts: () => answers.hasScripts ?? false,
    commitEdit: async () => answers.commitEdit ?? true,
    confirm: async (ask) => {
      confirms.push(ask);
      return confirmAnswers.shift() ?? true;
    },
    askBookName: async () => {
      askedName++;
      return nameAnswers.shift() ?? null;
    },
    headerProgress: () => ({ progress: () => {}, done: () => {} }),
    notice: (t) => notices.push(t),
    showReason: (name, reason) => notices.push(name + reason),
    error: (t) => errors.push(t),
    saveError: (t) => { if (t !== null) errors.push(t); },
    fail: (e) => errors.push(String(e)),
    openDownloadMenu: () => downloadMenu++,
    activeTableId: () => (answers.activeTableId === undefined ? "t1" : answers.activeTableId),
    saveStatus: () => answers.saveStatus ?? "unsaved",
    hasUnsaved: () => answers.unsaved ?? false,
    askUnsaved: async () => {
      askedUnsaved++;
      return answers.unsavedChoice ?? "cancel";
    },
    isBusy: () => answers.busy ?? false,
    isEditing: () => answers.editing ?? false,
    isInteracting: () => answers.interacting ?? false,
    setBusy: () => {},
    setSwitching: (on) => switching.push(on),
    askImportMode: async () => "separate",
    askEncoding: async () => null,
    askTruncate: async (title) => {
      truncateAsks.push(title);
      return answers.truncate ?? false;
    },
    fitWidth: (meta) => meta.width,
    showBook: (b, keepView) => {
      shown.push(b);
      keptViews.push(keepView ?? false);
    },
    measureLoad: (tableId) => measured.push(tableId),
    focusGrid: () => {},
  };
  return {
    ui,
    confirms,
    notices,
    errors,
    book: () => book,
    setBook: (b: BookInfo) => (book = b),
    askedName: () => askedName,
    downloadMenu: () => downloadMenu,
    shown,
    keptViews,
    switching,
    truncateAsks,
    measured,
    askedUnsaved: () => askedUnsaved,
  };
}

/** 偽物の Chrome・Edge（手元のファイルに書ける） */
function fakeLocal(options: { saveAs?: (string | null)[]; modified?: number | null; current?: File | null } = {}) {
  const written: string[] = [];
  const downloads: string[] = [];
  const picks: { suggestedName: string; preferred: FileFormat }[] = [];
  const saveAs = [...(options.saveAs ?? [])];
  const access: LocalFileAccess = {
    canWriteInPlace: true,
    pickToOpen: async (): Promise<OpenedFile | null> => null,
    fromDrop: async () => null,
    onLaunch: () => {},
    download: (_data, name) => downloads.push(name),
    pickToSave: async (suggestedName, preferred) => {
      picks.push({ suggestedName, preferred });
      const name = saveAs.shift();
      return name ? handle(name) : null;
    },
    write: async (h) => {
      written.push(h.name);
      return { lastModified: 1000 + written.length, size: 1 };
    },
    version: async () => options.modified == null ? null : { lastModified: options.modified, size: 1 },
    read: async () => options.current ?? null,
  };
  return { access, written, downloads, picks };
}

/** 偽物の Safari・Firefox（保存はダウンロード） */
function fakeDownloadOnly() {
  const downloads: string[] = [];
  const access: DownloadOnlyFileAccess = {
    canWriteInPlace: false,
    pickToOpen: async () => null,
    fromDrop: async () => null,
    onLaunch: () => {},
    download: (_data, name) => downloads.push(name),
  };
  return { access, downloads };
}

const opened = (name: string, format: FileTarget["format"], extra: Partial<FileTarget> = {}): FileTarget => ({
  handle: handle(name),
  name,
  format,
  version: { lastModified: 500, size: 1 },
  overwriteChecked: false,
  font: null,
  ...extra,
});

/** シナリオごとに新しいブックと入出力を用意する。 */
function localBook(answers: Answers = {}, options: Parameters<typeof fakeLocal>[0] = {}) {
  const e = fakeEngine();
  const f = fakeLocal(options);
  const u = fakeUi(e.engine, answers);
  return { e, f, u, files: new BookFiles(f.access, u.ui) };
}

it.each(["定数", "入力規則", "集計行の数式"])("%s があると .bluut を提案し、Excel に書き出しても閉じない", async (item) => {
  const { u, f, files, e } = localBook({ unsaved: true, unsavedChoice: "save", confirm: [true] }, { saveAs: ["出力.xlsx"] });
  const target = opened("元.tsv", "tsv");
  files.bookOpened(target);
  u.ui.hasConstants = () => item === "定数";
  u.ui.tables = () => [{ id: "t1", revision: 1, columns: [
    item === "入力規則" ? { validation: { kind: "length", min: 1 } } : item === "集計行の数式" ? { summaryFormula: "SUM(A)" } : {},
  ] }];
  expect(await files.confirmDiscard()).toBe(false);
  expect(f.picks[0]?.preferred).toBe("bluut");
  expect(f.written).toHaveLength(1);
  expect(e.types()).not.toContain("fileSaved");
  expect(files.getState().target).toEqual(target);
});

it("保存した絞り込み条件があると .bluut を優先し、集計条件の消失もまとめて知らせる", async () => {
  const { u, f, files } = localBook({ confirm: [false] }, { saveAs: ["結果.xlsx"] });
  const target = opened("元.xlsx", "xlsx");
  files.bookOpened(target);
  u.ui.tables = () => [{
    id: "t1", revision: 1, savedFilters: [{ name: "空", filters: [{ columnId: "c1", condition: { kind: "empty" } }], groups: [] }],
  }, { id: "t2", revision: 1, group: { sourceId: "t1", keys: ["c1"], metrics: [{ name: "行数", kind: "rows", columnId: "" }] } }];
  expect(await files.save()).toBe(false);
  expect(f.picks).toEqual([{ suggestedName: "Book.bluut", preferred: "bluut" }]);
  expect(u.confirms).toHaveLength(1);
  expect(u.confirms[0]!.paragraphs).toEqual([msg.group.loss, msg.filter.presetLoss]);
  expect(f.written).toEqual([]);
  expect(files.getState().target).toEqual(target);
});

it("集計表は .bluut を優先し、Excel への出力を断ると元ファイルと保存状態を保つ", async () => {
  const { u, f, files } = localBook({ confirm: [false] }, { saveAs: ["結果.xlsx"] });
  const target = opened("元.xlsx", "xlsx");
  files.bookOpened(target);
  u.ui.tables = () => [{ id: "t1", revision: 1 }, { id: "t2", revision: 1, group: {
    sourceId: "t1", keys: ["c1"], metrics: [{ name: "行数", kind: "rows", columnId: "" }],
  } }];
  expect(await files.save()).toBe(false);
  expect(f.picks).toEqual([{ suggestedName: "Book.bluut", preferred: "bluut" }]);
  expect(u.confirms[0]!.paragraphs).toEqual([msg.group.loss]);
  expect(f.written).toEqual([]);
  expect(files.getState().target).toEqual(target);
});

describe("BookFiles：計算できない行の書き出し", () => {
  it.each(["csv", "tsv", "xlsx"] as const)("%s のダウンロード中止でファイルと保存状態を変えない", async (format) => {
    const e = fakeEngine({ name: "売上", named: true });
    const f = fakeDownloadOnly();
    const u = fakeUi(e.engine, { confirm: [false], bookName: ["売上"] });
    u.ui.tables = () => [{ id: "t1", revision: 1, formulaErrors: { c3: 2 }, savedFilters: [{ name: "例", filters: [{ columnId: "c1", condition: { kind: "empty" } }], groups: [] }] }];
    const files = new BookFiles(f.access, u.ui);
    const before = files.getState();
    await files.download(format);
    expect(u.confirms).toHaveLength(1);
    expect(u.confirms[0]!.paragraphs.join("")).toContain("計算できない行が2行あります");
    expect(u.confirms[0]!.paragraphs).toContain(msg.filter.presetLoss);
    expect(f.downloads).toEqual([]);
    expect(files.getState()).toEqual(before);
    expect(e.requests).toContainEqual(format === "xlsx" ? { type: "exportErrorRows" } : { type: "exportErrorRows", tableId: "t1" });
  });

  it.each(["csv", "tsv", "xlsx"] as const)("%s に再度上書きする場合も入力規則と数式エラーを一緒に確認する", async (format) => {
    const { u, f, files } = localBook({ confirm: [false, true] });
    const target = opened("test." + format, format, { overwriteChecked: true });
    files.bookOpened(target);
    u.ui.tables = () => [{ id: "t1", revision: 1, formulaErrors: { c3: 2 }, violations: { c1: 1 } }];
    expect(await files.save()).toBe(false);
    expect(u.confirms[0]!.paragraphs.join("")).toContain(msg.validation.saveWarning(1));
    expect(u.confirms[0]!.paragraphs.join("")).toContain("計算できない行が2行あります");
    expect(f.written).toEqual([]);
    expect(files.getState().target).toEqual(target);
    expect(await files.save()).toBe(true);
    expect(u.confirms).toHaveLength(2);
    expect(f.written).toEqual([target.name]);
  });

  it("Bluut 形式では数式エラーがあっても行数の照会も確認も行わない", async () => {
    const { u, f, e, files } = localBook();
    files.bookOpened(opened("test.bluut", "bluut"));
    u.ui.tables = () => [{ id: "t1", revision: 1, formulaErrors: { c3: 2 } }];
    expect(await files.save()).toBe(true);
    expect(u.confirms).toEqual([]);
    expect(e.types()).not.toContain("exportErrorRows");
    expect(f.written).toEqual(["test.bluut"]);
  });
});

describe("BookFiles：保存前の入力規則の確認", () => {
  it("テーブルをまたいでセル数を合計し、取り消したときは保存先も尋ねない", async () => {
    const { u, f, files } = localBook({ confirm: [false, false, false] });
    u.ui.tables = () => [{ id: "t1", revision: 1, violations: { c1: 1, c2: 2 } }, { id: "t2", revision: 1, violations: { c1: 4 } }];
    expect(await files.save()).toBe(false);
    expect(await files.saveAs()).toBe(false);
    expect(await files.saveCopyWithoutHistory()).toBe(false);
    expect(u.confirms.map((c) => c.paragraphs)).toEqual(Array(3).fill([msg.validation.saveWarning(7)]));
    expect(f.picks).toHaveLength(0);
    expect(f.written).toHaveLength(0);
  });

  it("未検査の列があれば違反件数がなくても知らせる", async () => {
    const { u, files } = localBook({ confirm: [false] });
    u.ui.tables = () => [{ id: "t1", revision: 1, validationIncomplete: true }];
    expect(await files.save()).toBe(false);
    expect(u.confirms[0]?.paragraphs).toContain(msg.validation.incomplete);
  });
});

describe("BookFiles：Safari・Firefox の保存（ダウンロード）", () => {
  it("名前のないブックは、先に名前を聞く。やめたらダウンロードしない。名前を入れたら、その名前でダウンロードし、保存済みにする", async () => {
    const e = fakeEngine();
    const f = fakeDownloadOnly();
    const u = fakeUi(e.engine, { bookName: [null, "12月の見積"] });
    const files = new BookFiles(f.access, u.ui);

    expect(await files.save()).toBe(false);
    expect(u.askedName()).toBe(1);
    expect(f.downloads).toEqual([]);
    expect(files.getState().downloaded).toBe(false);

    expect(await files.save()).toBe(true);
    expect(f.downloads).toEqual(["12月の見積.bluut"]);
    expect(u.book()).toEqual({ name: "12月の見積", named: true });
    expect(files.getState().downloaded).toBe(true);
    expect(u.notices.at(-1)).toBe("「12月の見積.bluut」をダウンロードしました。ブラウザのダウンロードの一覧で、保存できたかを確かめてください");

    // 名前が付いたので、次は聞かない
    expect(await files.save()).toBe(true);
    expect(u.askedName()).toBe(2);
  });

  it("「名前を付けて保存」は、ダウンロードの形式のメニューを出す", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const files = new BookFiles(fakeDownloadOnly().access, u.ui);
    expect(await files.saveAs()).toBe(false);
    expect(u.downloadMenu()).toBe(1);
  });

  it("Excel 形式のダウンロードも名前を聞く。CSV・TSV はテーブルの名前なので聞かない。開いているテーブルがなければ断る", async () => {
    const e = fakeEngine();
    const f = fakeDownloadOnly();
    const u = fakeUi(e.engine, { bookName: ["売上"] });
    const files = new BookFiles(f.access, u.ui);
    await files.download("csv");
    expect(u.askedName()).toBe(0);
    await files.download("xlsx");
    expect(u.askedName()).toBe(1);
    expect(f.downloads).toEqual(["テーブル1.csv", "売上.xlsx"]);

    const none = fakeUi(e.engine, { activeTableId: null });
    await new BookFiles(f.access, none.ui).download("tsv");
    expect(none.errors).toEqual(["TSV にするテーブルがありません。左サイドパネルの「＋」で追加してください"]);
  });
});

describe("BookFiles：Chrome・Edge の保存（手元のファイル）", () => {
  it.each(["bluut", "csv", "tsv", "xlsx"] as const)("変更のない %s は確認も書き出しもせず、別名保存なら書き出せる", async (format) => {
    const { e, f, u, files } = localBook({ saveStatus: "saved" }, { saveAs: ["別名.bluut"], modified: 999 });
    const original = opened(`売上.${format}`, format);
    files.bookOpened(original);
    expect(await files.save()).toBe(true);
    expect(files.getState().target).toEqual(original);
    expect(u.confirms).toEqual([]);
    expect(f.picks).toEqual([]);
    expect(f.written).toEqual([]);
    expect(e.requests).toEqual([]);
    expect(await files.saveAs()).toBe(true);
    expect(f.written).toEqual(["別名.bluut"]);
  });

  it("表の取り込み中は元の CSV の上書き確認も保存先の選択も始めない", async () => {
    const { f, u, files } = localBook({ busy: true, saveStatus: "unsaved" });
    files.bookOpened(opened("売上.csv", "csv"));
    expect(await files.save()).toBe(false);
    expect(await files.saveAs()).toBe(false);
    expect(u.confirms).toEqual([]);
    expect(f.picks).toEqual([]);
    expect(f.written).toEqual([]);
  });

  it("表示だけを変更した Bluut ファイルは上書き対象になる", async () => {
    const { f, files } = localBook({ saveStatus: "viewUnsaved" });
    files.bookOpened(opened("売上.bluut", "bluut"));
    expect(await files.save()).toBe(true);
    expect(f.written).toEqual(["売上.bluut"]);
  });

  it("保存中に再び保存を頼んでも、完了時に変更が残っていなければ書き直さない", async () => {
    const answers: Answers = { saveStatus: "unsaved" };
    const { e, f, files } = localBook(answers);
    files.bookOpened(opened("売上.bluut", "bluut"));
    const { started, release } = e.holdContent();
    const first = files.save();
    await started;
    const queued = files.save();
    answers.saveStatus = "saved";
    release();
    expect(await Promise.all([first, queued])).toEqual([true, true]);
    expect(e.types()).toEqual(["fileContent", "fileSaved"]);
    expect(f.written).toEqual(["売上.bluut"]);
  });

  it("新しいブックは保存先を聞き（初めは Book.bluut）、2回目からはそのファイルに上書きする", async () => {
    const { f, u, files } = localBook({}, { saveAs: ["見積.bluut"] });

    expect(await files.save()).toBe(true);
    expect(f.picks).toEqual([{ suggestedName: "Book.bluut", preferred: "bluut" }]);
    expect(f.written).toEqual(["見積.bluut"]);
    expect(files.getState().target).toMatchObject({ name: "見積.bluut", format: "bluut", overwriteChecked: true, version: { lastModified: 1001, size: 1 } });
    expect(u.book()).toEqual({ name: "見積", named: true });
    expect(u.notices.at(-1)).toBe("「見積.bluut」に保存しました");

    expect(await files.save()).toBe(true);
    expect(f.picks).toHaveLength(1);
    expect(f.written).toEqual(["見積.bluut", "見積.bluut"]);
    expect(u.confirms).toEqual([]);
  });

  it.each(["csv", "tsv", "xlsx"] as const)("コードを含むブックは元の %s を上書きせず、専用形式で保存できる", async (format) => {
    const name = `売上.${format}`;
    const { e, f, u, files } = localBook({ hasScripts: true }, { saveAs: [name, "売上.bluut"] });
    u.setBook({ name: "売上", named: true });
    files.bookOpened(opened(name, format));
    expect(await files.save()).toBe(false);
    expect(f.picks).toEqual([{ suggestedName: "売上.bluut", preferred: "bluut" }]);
    expect(u.errors).toEqual([msg.scripts.saveFormat]);
    expect(e.requests).toEqual([]);
    expect(f.written).toEqual([]);
    expect(files.getState().target).toMatchObject({ name, format });

    expect(await files.save()).toBe(true);
    expect(f.written).toEqual(["売上.bluut"]);
    expect(files.getState().target).toMatchObject({ name: "売上.bluut", format: "bluut" });
  });

  it("別名保存の書き込み失敗を保存済みにせず、保存先と操作可能な状態を保つ", async () => {
    const { e, f, u, files } = localBook({}, { saveAs: ["別名.bluut"] });
    const original = opened("見積.bluut", "bluut");
    files.bookOpened(original);
    const write = f.access.write;
    f.access.write = async () => { throw new FileWriteError("書き込み失敗"); };
    expect(await files.saveAs()).toBe(false);
    expect(u.errors).toEqual(["書き込み失敗"]);
    expect(e.requests).toEqual([{ type: "fileContent", format: "bluut" }, { type: "discardSave", revision: 1 }]);
    expect(files.getState()).toMatchObject({ target: original, saving: false });
    f.access.write = write;
    expect(await files.save()).toBe(true);
    expect(f.written).toEqual(["見積.bluut"]);
    expect(e.types()).toEqual(["fileContent", "discardSave", "fileContent", "fileSaved"]);
  });

  it("開いた Excel のファイルに初めて上書きするときは、消えるものとフォントを変えることを書いて確かめる。やめたら書かない。一度上書きしたら次は聞かない", async () => {
    const { f, u, files } = localBook({ confirm: [false, true] });
    files.bookOpened(opened("売上.xlsx", "xlsx", { font: "游ゴシック", version: null }));

    expect(await files.save()).toBe(false);
    expect(f.written).toEqual([]);
    expect(u.confirms[0]!.title).toBe("「売上.xlsx」に上書き保存");
    expect(u.confirms[0]!.paragraphs).toHaveLength(2);
    expect(u.confirms[0]!.paragraphs[1]).toContain("元の「游ゴシック」から BIZ UDゴシック に変えます");

    expect(await files.save()).toBe(true);
    expect(f.written).toEqual(["売上.xlsx"]);
    expect(files.getState().target).toMatchObject({ overwriteChecked: true, font: "BIZ UDゴシック" });
    expect(await files.save()).toBe(true);
    expect(u.confirms).toHaveLength(2);
  });

  it("名前を付けて保存で CSV・TSV を選んだら、書く前に値だけになることを確かめる。やめたら書かず、保存先も変えない。保存したら次の上書きでは聞かない", async () => {
    const { f, u, files } = localBook({ confirm: [false, true] }, { saveAs: ["売上.csv", "売上.tsv"] });
    files.bookOpened(opened("見積.bluut", "bluut"));

    expect(await files.saveAs()).toBe(false);
    expect(u.confirms[0]).toMatchObject({ title: "「売上.csv」に保存", confirmLabel: "保存" });
    expect(u.confirms[0]!.paragraphs[0]).toContain("CSV には値だけを書きます");
    expect(f.written).toEqual([]);
    expect(files.getState().target).toMatchObject({ name: "見積.bluut", format: "bluut" });

    expect(await files.saveAs()).toBe(true);
    expect(u.confirms[1]!.paragraphs[0]).toContain("TSV には値だけを書きます");
    expect(f.written).toEqual(["売上.tsv"]);
    expect(files.getState().target).toMatchObject({ name: "売上.tsv", format: "tsv", overwriteChecked: true });

    expect(await files.save()).toBe(true);
    expect(u.confirms).toHaveLength(2);
    expect(f.written).toEqual(["売上.tsv", "売上.tsv"]);
  });

  it("名前を付けて保存で .bluut・Excel 形式を選んだときは、確かめずに書く", async () => {
    const { f, u, files } = localBook({}, { saveAs: ["見積.bluut", "見積.xlsx"] });
    expect(await files.saveAs()).toBe(true);
    expect(await files.saveAs()).toBe(true);
    expect(u.confirms).toEqual([]);
    expect(f.written).toEqual(["見積.bluut", "見積.xlsx"]);
  });

  it("CSV に初めて上書きするときは、値だけになることを確かめる。元のフォントが BIZ UDゴシックなら、Excel でもフォントのことは書かない", async () => {
    const e = fakeEngine();
    const csv = fakeUi(e.engine);
    const files = new BookFiles(fakeLocal().access, csv.ui);
    files.bookOpened(opened("売上.csv", "csv", { version: null }));
    await files.save();
    expect(csv.confirms[0]!.paragraphs[0]).toContain("CSV には値だけを書きます");

    const xlsx = fakeUi(e.engine);
    const files2 = new BookFiles(fakeLocal().access, xlsx.ui);
    files2.bookOpened(opened("売上.xlsx", "xlsx", { font: "BIZ UDゴシック", version: null }));
    await files2.save();
    expect(xlsx.confirms[0]!.paragraphs).toHaveLength(1);
  });

  it("開いたあとにほかで書き換えられていたら、上書きしてよいか確かめる", async () => {
    const { f, u, files } = localBook({ confirm: [false] }, { modified: 999 });
    files.bookOpened(opened("見積.bluut", "bluut", { version: { lastModified: 500, size: 1 } }));
    expect(await files.save()).toBe(false);
    expect(u.confirms).toEqual([expect.objectContaining({ danger: true, paragraphs: [expect.stringContaining("ほかのアプリなどで書き換えられています")] })]);
    expect(f.written).toEqual([]);
  });

  it(".xls には書けないので、保存先を選んでもらう（初めは .xlsx）。.xls を選んだら理由を出して断る", async () => {
    const e = fakeEngine({ name: "古い表", named: true });
    const f = fakeLocal({ saveAs: ["古い表.xls"] });
    const u = fakeUi(e.engine);
    u.setBook({ name: "古い表", named: true });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("古い表.xls", "xls"));
    expect(await files.save()).toBe(false);
    expect(f.picks).toEqual([{ suggestedName: "古い表.xlsx", preferred: "xlsx" }]);
    expect(u.errors).toEqual(["「古い表.xls」には保存できません。ファイル名の最後を .bluut・.xlsx・.csv・.tsv のどれかにしてください"]);
  });

  it("保存中にもう一度頼まれたら、何回頼まれても、終わってから1回だけ続けて保存する。保存中は saving", async () => {
    const { e, f, files } = localBook();
    files.bookOpened(opened("見積.bluut", "bluut", { version: null }));
    const { started, release } = e.holdContent();
    const first = files.save();
    await started;
    expect(files.isSaving).toBe(true);
    expect(files.getState().saving).toBe(true);
    const second = files.save();
    const third = files.save();
    release();
    expect(await Promise.all([first, second, third])).toEqual([true, true, true]);
    expect(e.types()).toEqual(["fileContent", "fileSaved", "fileContent", "fileSaved"]);
    expect(f.written).toEqual(["見積.bluut", "見積.bluut"]);
    expect(files.isSaving).toBe(false);
    expect(files.getState().saving).toBe(false);
  });

  it("上書き中の別名保存は完了を待ち、その後の保存にも新しい保存先を使う", async () => {
    const { e, f, files } = localBook({}, { saveAs: ["新版.bluut"] });
    files.bookOpened(opened("原本.bluut", "bluut"));
    const { started, release } = e.holdContent();
    const first = files.save();
    await started;
    const second = files.saveAs();
    // 先の保存を止めたまま、後続の非同期処理が進めるところまで進める。
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f.written).toEqual([]);
    expect(files.isSaving).toBe(true);
    release();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(await files.save()).toBe(true);
    expect(f.written).toEqual(["原本.bluut", "新版.bluut", "新版.bluut"]);
    expect(files.isSaving).toBe(false);
  });

  it("別名保存の保存先を選んでいる間に保存を押しても原本には書き込まない", async () => {
    const { f, files } = localBook();
    files.bookOpened(opened("原本.bluut", "bluut"));
    let choose!: () => void;
    const picking = new Promise<void>((resolve) => {
      f.access.pickToSave = () => new Promise((accept) => {
        choose = () => accept(handle("新版.bluut"));
        resolve();
      });
    });
    const first = files.saveAs();
    await picking;
    const second = files.save();
    choose();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(f.written).toEqual(["新版.bluut", "新版.bluut"]);
  });

  it("別名保存を取り消したら、待機中の通常保存で元ファイルを上書きしない", async () => {
    const { f, files } = localBook({}, { saveAs: [null] });
    files.bookOpened(opened("原本.bluut", "bluut"));
    expect(await Promise.all([files.saveAs(), files.save()])).toEqual([false, false]);
    expect(f.written).toEqual([]);
    expect(files.isSaving).toBe(false);
  });

  it("保存内容の生成中に別ブックに切り替わった場合、古い保存先を復元しない", async () => {
    const { e, f, files } = localBook();
    files.bookOpened(opened("原本.bluut", "bluut"));
    const { started, release } = e.holdContent();
    const first = files.save();
    await started;
    const next = opened("別ブック.bluut", "bluut");
    files.bookOpened(next);
    release();
    expect(await first).toBe(false);
    expect(f.written).toEqual([]);
    expect(files.getState().target).toBe(next);
  });

  it.each([false, true])("別名保存の生成中に新規保存先に同名ファイルが現れたら確認に従う（許可 %s）", async (allow) => {
    const options = { saveAs: ["新版.bluut"], modified: null as number | null };
    const { e, f, u, files } = localBook({ confirm: [allow] }, options);
    const original = opened("原本.bluut", "bluut");
    files.bookOpened(original);
    const { started, release } = e.holdContent();
    const saving = files.saveAs();
    await started;
    options.modified = 700;
    release();
    expect(await saving).toBe(allow);
    expect(u.confirms).toMatchObject([{ danger: true, paragraphs: [msg.app.changedOutside] }]);
    if (allow) {
      expect(f.written).toEqual(["新版.bluut"]);
      expect(e.types()).toContain("fileSaved");
      expect(files.getState().target?.name).toBe("新版.bluut");
    } else {
      expect(f.written).toEqual([]);
      expect(e.types()).not.toContain("fileSaved");
      expect(files.getState().target).toEqual(original);
    }
    expect(files.isSaving).toBe(false);
  });

  it("別名保存で保存先の状態を取得できなければ書き込まずエラーを知らせる", async () => {
    const { e, f, u, files } = localBook({}, { saveAs: ["新版.bluut"] });
    f.access.version = async () => { throw new Error("読み取り失敗"); };
    expect(await files.saveAs()).toBe(false);
    expect(u.errors).toHaveLength(1);
    expect(f.written).toEqual([]);
    expect(e.types()).not.toContain("fileSaved");
    expect(files.isSaving).toBe(false);
  });

  it.each([500, 600])("保存内容の生成中に外部で変更されたら上書きを拒否できる（生成前の更新時刻 %i）", async (modified) => {
    const options = { modified };
    const confirm = modified === 500 ? [false] : [true, false];
    const { e, f, u, files } = localBook({ confirm }, options);
    const original = opened("原本.bluut", "bluut", { version: { lastModified: 500, size: 1 } });
    files.bookOpened(original);
    const { started, release } = e.holdContent();
    const saving = files.save();
    await started;
    options.modified = 700;
    release();
    expect(await saving).toBe(false);
    expect(u.confirms).toHaveLength(confirm.length);
    expect(u.confirms.at(-1)).toMatchObject({ danger: true, paragraphs: [msg.app.changedOutside] });
    expect(f.written).toEqual([]);
    expect(e.types()).not.toContain("fileSaved");
    expect(files.getState().target).toEqual(original);
    expect(files.isSaving).toBe(false);
  });

  it("何も入っていないブックは保存しない。入力中のセルが型に合わなければ保存しない", async () => {
    const e = fakeEngine();
    const blank = fakeUi(e.engine, { blank: true });
    const f = fakeLocal({ saveAs: ["a.bluut"] });
    expect(await new BookFiles(f.access, blank.ui).save()).toBe(false);
    expect(blank.notices[0]).toContain("保存");
    const invalid = fakeUi(e.engine, { commitEdit: false });
    expect(await new BookFiles(f.access, invalid.ui).save()).toBe(false);
    expect(invalid.errors[0]).toContain("入力中のセルの値が型に合わない");
    expect(f.written).toEqual([]);
  });

  it("Safari・Firefox では、開いたファイルを保存先として覚えない", () => {
    const files = new BookFiles(fakeDownloadOnly().access, fakeUi(fakeEngine().engine).ui);
    files.bookOpened(opened("見積.bluut", "bluut"));
    expect(files.getState().target).toBeNull();
  });
});

const file = (name: string, size = 10) => new File(["x".repeat(size)], name);

describe("BookFiles：進行中の処理をキャンセル", () => {
  it.each(["売上.csv", "売上.xlsx", "売上.bluut"])("%s の読込を中止すると元のブックと保存先を保つ", async (name) => {
    const { u, files } = localBook();
    const previous = opened("元.bluut", "bluut");
    files.bookOpened(previous);
    let busy = false;
    u.ui.setBusy = (view) => {
      busy = view !== null;
      if (view?.loaded) view.cancel?.();
    };
    await files.open({ file: file(name), handle: handle(name) });
    expect(files.getState().target).toBe(previous);
    expect(u.shown).toEqual([]);
    expect(u.errors).toEqual([]);
    expect(u.notices).toEqual([]);
    expect(u.switching).toEqual([true, false]);
    expect(busy).toBe(false);
  });

  it("長いセルを切り詰める確認を終えた後の再読込も中止できる", async () => {
    const { u, files, e } = localBook({ truncate: true });
    u.ui.setBusy = (view) => {
      if (u.truncateAsks.length && view?.loaded) view.cancel?.();
    };
    await files.open({ file: file("長文.csv", 200), handle: null });
    expect(e.types()).toEqual(["openCsv", "openCsv"]);
    expect(u.shown).toEqual([]);
    expect(u.errors).toEqual([]);
    expect(u.notices).toEqual([]);
  });

  it.each(["csv", "tsv", "xlsx", "bluut"] as const)("%s の作成を中止するとダウンロードも成功通知も行わない", async (format) => {
    const { u, files, f } = localBook();
    u.setBook({ name: "元", named: true });
    let done = false;
    u.ui.headerProgress = (_label, cancel) => ({
      progress: () => cancel?.(),
      done: () => { done = true; },
    });
    await files.download(format);
    expect(f.downloads).toEqual([]);
    expect(u.notices).toEqual([]);
    expect(u.errors).toEqual([]);
    expect(done).toBe(true);
  });
});

describe("BookFiles：開く", () => {
  it("開いたブックを表示し、Chrome・Edge なら開いたファイルを保存先として覚える（Excel は本文のフォントも）。CSV・Excel は表が描けるまでを測る", async () => {
    const { u, files } = localBook();
    await files.open({ file: file("売上.xlsx"), handle: handle("売上.xlsx") });
    expect(u.shown).toHaveLength(1);
    expect(files.getState().target).toMatchObject({ name: "売上.xlsx", format: "xlsx", overwriteChecked: false, font: "游ゴシック" });
    expect(u.measured).toEqual(["t1"]);
    expect(u.notices).toEqual([]);
    // 切り替えのあいだだけ表への入力を止める
    expect(u.switching).toEqual([true, false]);

    await files.open({ file: file("見積.bluut"), handle: null });
    expect(u.measured).toEqual(["t1"]);
    expect(files.getState().target).toMatchObject({ name: "見積.bluut", handle: null, version: null });
  });

  it("開けない種類のファイルは理由を出して断る（.xlsb は別の案内）", async () => {
    const { e, u, files } = localBook();
    await files.open({ file: file("メモ.docx"), handle: null });
    await files.open({ file: file("売上.xlsb"), handle: null });
    await files.open({ file: file("旧版.frogel"), handle: null });
    expect(u.errors).toHaveLength(3);
    expect(u.errors[2]).toContain("「旧版.frogel」は開けません");
    expect(u.errors[0]).toContain("「メモ.docx」は開けません");
    expect(u.errors[1]).not.toBe(u.errors[0]);
    expect(u.errors[1]).toContain("バイナリ形式の .xlsb は読めないので、Excel で .xlsx 形式で保存し直して");
    expect(e.requests).toEqual([]);
  });

  it("「保存する」を選んでも、保存しているあいだの変更が残っていれば続けない。残っていなければ続ける", async () => {
    const e = fakeEngine();
    const answers: Answers = { unsaved: true, unsavedChoice: "save" };
    const u = fakeUi(e.engine, answers);
    const f = fakeLocal();
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("見積.bluut", "bluut", { version: null }));
    e.changeWhileSaving(true);
    expect(await files.confirmDiscard()).toBe(false);
    expect(f.written).toEqual(["見積.bluut"]);
    expect(u.errors).toEqual([msg.app.changedWhileSaving]);
    // ほかのファイルを開くときも同じ
    await files.open({ file: file("売上.csv"), handle: null });
    expect(u.shown).toEqual([]);
    expect(u.switching).toEqual([true, false]);

    // 保存が終わったときに、まだ確定していない入力があるときも続けない
    e.changeWhileSaving(false);
    answers.editing = true;
    expect(await files.confirmDiscard()).toBe(false);

    answers.editing = false;
    expect(await files.confirmDiscard()).toBe(true);
    expect(u.errors).toHaveLength(3);
  });

  it("保存していない変更があれば聞く。キャンセルなら開かない。保存中は開かない", async () => {
    const { e, u, files } = localBook({ unsaved: true, unsavedChoice: "cancel" });
    await files.open({ file: file("売上.csv"), handle: null });
    expect(u.askedUnsaved()).toBe(1);
    expect(u.shown).toEqual([]);
    expect(u.switching).toEqual([true, false]);

    const discard = fakeUi(e.engine, { unsaved: true, unsavedChoice: "discard" });
    await new BookFiles(fakeLocal().access, discard.ui).open({ file: file("売上.csv"), handle: null });
    expect(discard.shown).toHaveLength(1);

    const saving = fakeUi(e.engine);
    const f = fakeLocal();
    const files2 = new BookFiles(f.access, saving.ui);
    files2.bookOpened(opened("見積.bluut", "bluut", { version: null }));
    const { started, release } = e.holdContent();
    const save = files2.save();
    await started;
    await files2.open({ file: file("売上.csv"), handle: null });
    await files2.chooseToOpen();
    expect(saving.errors).toEqual([msg.app.saving, msg.app.saving]);
    expect(saving.shown).toEqual([]);
    release();
    await save;
  });

  it("10万字を超えるセルがあれば、切り詰めて開くか聞く。やめたら開かない。切り詰めるなら開き直す", async () => {
    const e = fakeEngine();
    const no = fakeUi(e.engine, { truncate: false });
    await new BookFiles(fakeLocal().access, no.ui).open({ file: file("長文.csv", 200), handle: null });
    expect(no.truncateAsks).toEqual([msg.app.openTitle("長文.csv")]);
    expect(no.shown).toEqual([]);

    const yes = fakeUi(e.engine, { truncate: true });
    await new BookFiles(fakeLocal().access, yes.ui).open({ file: file("長文.csv", 200), handle: null });
    expect(yes.shown).toHaveLength(1);
    expect(e.requests.filter((r) => r.type === "openCsv").map((r) => r.type === "openCsv" && r.truncateLongText)).toEqual([undefined, undefined, true]);
  });

  it("読めなかったファイルは、エンジンの理由を出し、今のブックのまま", async () => {
    const { u, files } = localBook();
    const original = opened("見積.bluut", "bluut");
    files.bookOpened(original);
    await files.open({ file: file("壊れた.bluut", 0), handle: null });
    expect(files.getState().target).toEqual(original);
    expect(u.switching).toEqual([true, false]);
    expect(u.errors).toEqual(["「壊れた.bluut」を開けませんでした"]);
    expect(u.shown).toEqual([]);
  });

  it("「開く」とドロップは、FileAccess から受け取ったファイルを開く", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const f = fakeLocal();
    f.access.pickToOpen = async () => ({ file: file("a.csv"), handle: handle("a.csv") });
    f.access.fromDrop = async () => ({ file: file("b.tsv"), handle: null });
    const files = new BookFiles(f.access, u.ui);
    await files.chooseToOpen();
    await files.openDropped({} as DataTransfer);
    expect(u.shown.map(({ book }) => book.name)).toEqual(["a", "b"]);
    expect(u.notices).toEqual([]);
  });

  it.each([
    ["見積.bluut", "bluut"],
    ["売上.csv", "csv"],
    ["売上.tsv", "tsv"],
    ["売上.xlsx", "xlsx"],
    ["マクロ.xlsm", "xls"],
    ["古い表.xls", "xls"],
  ] as const)("インストールしたアプリで %s をダブルクリックすると、受信開始後に開いて保存先を覚える", async (name, format) => {
    const { f, u, files } = localBook();
    let launch: ((file: OpenedFile) => void) | null = null;
    f.access.onLaunch = (open) => { launch = open; };
    expect(launch).toBeNull();
    files.listenLaunch();
    launch!({ file: file(name), handle: handle(name) });
    await expect.poll(() => u.shown.length).toBe(1);
    expect(u.notices).toEqual([]);
    expect(files.getState().target).toMatchObject({ name, format });
  });

  it(".xlsm は .xls と同じく上書きせず、最初に .xlsx を提案する", async () => {
    const e = fakeEngine({ name: "マクロ", named: true });
    const f = fakeLocal({ saveAs: [] });
    const u = fakeUi(e.engine);
    u.setBook({ name: "マクロ", named: true });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("マクロ.xlsm", "xls"));
    expect(await files.save()).toBe(false);
    expect(f.picks).toEqual([{ suggestedName: "マクロ.xlsx", preferred: "xlsx" }]);
  });
});

describe("BookFiles：外で書き換えられた .bluut の読み直し", () => {
  /** 外で書き換えたあとのファイル（内容は偽物のエンジンが開けるように1バイト以上） */
  const changed = (name: string, lastModified: number) => new File(["x"], name, { lastModified });

  it("最終更新の時刻が変わっていたら、表示を残して読み直し、知らせる。保存先の時刻も覚え直す", async () => {
    const { e, u, files } = localBook({}, { current: changed("売上.bluut", 900) });
    files.bookOpened(opened("売上.bluut", "bluut"));
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
    expect(u.keptViews).toEqual([true]);
    expect(u.notices).toEqual([msg.app.reloadedOutside("売上.bluut")]);
    expect(files.getState().target).toMatchObject({ name: "売上.bluut", version: { lastModified: 900, size: 1 } });
    // 同じ時刻のままなら、もう読み直さない
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
  });

  it("時刻とサイズが同じなら何もしない", async () => {
    const { e, u, files } = localBook({}, { current: changed("売上.bluut", 500) });
    files.bookOpened(opened("売上.bluut", "bluut"));
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    expect(u.notices).toEqual([]);
  });

  it("保存していない変更があれば読み直さず、同じ変更については1回だけ知らせる", async () => {
    const { e, u, files } = localBook({ unsaved: true }, { current: changed("売上.bluut", 900) });
    files.bookOpened(opened("売上.bluut", "bluut"));
    await files.checkOutside();
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    expect(u.notices).toEqual([msg.app.changedOutsideUnsaved("売上.bluut")]);
    expect(files.getState().target?.version?.lastModified).toBe(500);
  });

  it("入力中・読み込み中は確かめない（次に確かめるときに読み直す）", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: changed("売上.bluut", 900) });
    const answers = { interacting: true, busy: false };
    const u = fakeUi(e.engine, answers);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.bluut", "bluut"));
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    answers.interacting = false;
    answers.busy = true;
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    answers.busy = false;
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
  });

  it("見張るのは .bluut だけ（Excel・CSV は読み直さない）", async () => {
    const { e, files } = localBook({}, { current: changed("売上.xlsx", 900) });
    files.bookOpened(opened("売上.xlsx", "xlsx"));
    await files.checkOutside();
    expect(e.types()).toEqual([]);
  });

  it("自分で保存したあとは、保存で変わった時刻を覚え直しているので読み直さない", async () => {
    const { e, files } = localBook({}, { modified: 500, current: changed("売上.bluut", 1001) });
    files.bookOpened(opened("売上.bluut", "bluut"));
    expect(await files.save()).toBe(true);
    await files.checkOutside();
    expect(e.types()).toEqual(["fileContent", "fileSaved"]);
  });

  it("読み直しに失敗したら理由を出し、同じ変更では繰り返さない", async () => {
    const { e, u, files } = localBook({}, { current: new File([], "売上.bluut", { lastModified: 900 }) });
    files.bookOpened(opened("売上.bluut", "bluut"));
    await files.checkOutside();
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
    expect(u.errors).toEqual(["「売上.bluut」を開けませんでした"]);
  });
});

describe("デスクトップの保存先の寿命", () => {
  it("失敗した読み込み候補を捨て、再読み込みでは同じ保存先を保持し、新規ブックで解放する", async () => {
    const { f, files } = localBook();
    const released: string[] = [];
    f.access.release = h => { released.push(h.name); };
    const original = opened("原本.bluut", "bluut");
    files.bookOpened(original);
    await files.open({ file: new File([], "壊れた.bluut"), handle: handle("壊れた.bluut") });
    files.bookOpened({ ...original });
    expect(released).toEqual(["壊れた.bluut"]);
    files.bookOpened(null);
    expect(released).toEqual(["壊れた.bluut", "原本.bluut"]);
  });

  it("別名保存を取り消すと候補だけ、成功すると旧保存先だけを解放する", async () => {
    const { f, files } = localBook({ confirm: [false] }, { saveAs: ["出力.csv", "新版.bluut"] });
    const released: string[] = [];
    f.access.release = h => { released.push(h.name); };
    files.bookOpened(opened("原本.bluut", "bluut"));
    expect(await files.saveAs()).toBe(false);
    expect(released).toEqual(["出力.csv"]);
    expect(await files.saveAs()).toBe(true);
    expect(released).toEqual(["出力.csv", "原本.bluut"]);
    expect(files.getState().target?.name).toBe("新版.bluut");
  });

  it("履歴を含まないコピーを保存したら書き出し先の権限を手放す", async () => {
    const { f, files } = localBook({}, { saveAs: ["コピー.bluut"] });
    const released: string[] = [];
    f.access.release = h => { released.push(h.name); };
    files.bookOpened(opened("原本.bluut", "bluut"));
    expect(await files.saveCopyWithoutHistory()).toBe(true);
    expect(released).toEqual(["コピー.bluut"]);
    expect(files.getState().target?.name).toBe("原本.bluut");
  });
});

it("同じ時刻でもサイズが変わった .bluut は読み直す", async () => {
  const { e, files } = localBook({}, { current: new File(["xx"], "売上.bluut", { lastModified: 500 }) });
  files.bookOpened(opened("売上.bluut", "bluut"));
  await files.checkOutside();
  await files.checkOutside();
  expect(e.types()).toEqual(["openFile"]);
});

it("同じ時刻・サイズでも保存後に別ファイルに置換されたら上書き前に確かめる", async () => {
  const { f, u, files } = localBook({ confirm: [false] });
  files.bookOpened(opened("売上.bluut", "bluut"));
  f.access.write = async () => ({ lastModified: 500, size: 1, identity: "saved" });
  expect(await files.save()).toBe(true);
  f.access.version = async () => ({ lastModified: 500, size: 1, identity: "replaced" });
  expect(await files.save()).toBe(false);
  expect(u.confirms).toMatchObject([{ danger: true }]);
});

it("別名保存で選択後と確認中に同日時・同サイズの差し替えが続いたら、そのつど確認する", async () => {
  const { f, u, files } = localBook({ confirm: [true, false] });
  files.bookOpened(opened("売上.bluut", "bluut"));
  const selectedVersion = { lastModified: 500, size: 1, identity: "selected" };
  f.access.pickToSave = async () => ({ id: "save", name: "新版.bluut", selectedVersion });
  let count = 0;
  f.access.version = async () => ({ ...selectedVersion, identity: String(++count) });
  expect(await files.saveAs()).toBe(false);
  expect(u.confirms).toMatchObject([{ danger: true }, { danger: true }]);
  expect(f.written).toEqual([]);
});

it.each(["next.csv", "next.xlsx"])("列幅調整が失敗しても %s の表示と保存先が揃う", async name => {
  const { e, f, u, files } = localBook();
  files.bookOpened(opened("old.bluut", "bluut"));
  e.withWidths();
  if (name.endsWith(".csv")) u.ui.fitWidth = () => { throw new Error("measure"); };
  await files.open({ file: file(name), handle: handle(name) });
  expect(u.shown[0]?.book.name).toBe("next");
  expect(files.getState().target?.name).toBe(name);
  expect(e.types().includes("setImportWidths")).toBe(name.endsWith(".xlsx"));
  expect(await files.save()).toBe(true);
  expect(f.written).toEqual([name]);
});
