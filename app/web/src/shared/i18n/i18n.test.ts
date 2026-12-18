import { COLUMN_TYPES } from "../schema";
import { afterEach, describe, expect, it } from "vitest";
import { copiedTableName, defaultColumnName, defaultConstantName, defaultTableName, detectLocale, isDefaultColumnName, isDefaultTableName, LOCALES, locale, msg, setLocale } from ".";
import { Workbook } from "../../engine/workbook";
import { ja } from "./ja";
import { scriptMessages } from "./bookScripts";
import { functionErrors } from "./custom";
import { debugMessages } from "./debug";
import { runtimeMessages } from "./macroRuntime";

// ブック内のコードに関する文言は msg とは別の表で管理している。
const scriptTexts = () => ({
  bookScripts: scriptMessages(), custom: functionErrors(), debug: debugMessages(), runtime: runtimeMessages(),
});
const languages = LOCALES.map(({ id }) => id);
const translations = languages.filter((id) => id !== "ja");

/** 表のキーを、入れ子もたどって並べる（関数は引数の数も） */
function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path];
  if (typeof value === "function") return [`${path}(${value.length})`];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => shape(v, path ? `${path}.${k}` : k));
}

afterEach(() => setLocale("ja"));

describe("表示言語", () => {
  it("どの言語でもヘルプと履歴の製品名は Bluut と表示する", async () => {
    for (const id of languages) {
      await setLocale(id);
      expect(msg.commands.about, id).toContain("Bluut");
      expect(msg.help.aboutLead, id).toContain("Bluut");
      expect(msg.snapshotDialog.appVersion("1.2.3"), id).toContain("Bluut");
    }
  });

  it("どの言語の表も、日本語の表と同じキーを持つ（型でも確かめているが、関数の引数の数も見る）", async () => {
    const scriptKeys = shape(scriptTexts());
    for (const id of translations) {
      await setLocale(id);
      expect(shape(msg), id).toEqual(shape(ja));
      expect(shape(scriptTexts()), id).toEqual(scriptKeys);
    }
  });

  it("空の文言がない（数式の書き方の例の行で、わざと空にした値は除く）", async () => {
    for (const id of languages) {
      await setLocale(id);
      const empty: string[] = [];
      const check = (text: string, path: string) => { if (!text.trim()) empty.push(path); };
      eachText(msg, check, "", false);
      eachText(scriptTexts(), check, "", false);
      expect(empty.filter((key) => !/^guide\.sample\.\d+\.value$/.test(key)), id).toEqual([]);
    }
  });

  it("保存先とダウンロードで専用形式の名称を統一し、製品名と拡張子を区別する", async () => {
    for (const id of languages) {
      await setLocale(id);
      expect(msg.download.bluutTitle, id).toBe(msg.files.bluut);
      expect(msg.files.bluut, id).toContain("Bluut");
      expect(msg.scripts.saveFormat, id).toContain(".bluut");
    }
  });

  it("翻訳先に日本語のかなが残らない", async () => {
    for (const id of translations) {
      await setLocale(id);
      const found: string[] = [];
      const check = (text: string, key: string) => { if (/[ぁ-ゖァ-ヺ]/.test(text)) found.push(key); };
      eachText(msg, check);
      eachText(scriptTexts(), check);
      expect(found, id).toEqual([]);
    }
  });

  it("同じ選択欄の項目を表示名で区別できる", async () => {
    for (const id of languages) {
      await setLocale(id);
      const groups = { tabs: msg.ribbon.tabs, modes: msg.find.modes, kinds: msg.filter.kinds, types: msg.types };
      for (const [name, group] of Object.entries(groups)) {
        const labels = Object.values(group).filter((value): value is string => typeof value === "string")
          .map(value => value.normalize("NFKC").trim().toLocaleLowerCase(id));
        expect(new Set(labels).size, id + "." + name).toBe(labels.length);
      }
    }
  });

  it("翻訳後もヘルプと入力例で使う記号やコマンドが残る", async () => {
    for (const id of languages) {
      await setLocale(id);
      expect(msg.find.replacementRegexHint, id).toContain("$1");
      expect(msg.find.replacementRegexHint, id).toContain("\\n");
      expect(msg.help.shortcutsLead("Ctrl+K"), id).toContain("++Ctrl+K++");
      for (const key of ["gridKeys", "listKeys"] as const) {
        const modifiers = (rows: typeof msg.help[typeof key]) => rows.map(([keys]) => keys?.includes("{mod}"));
        expect(modifiers(msg.help[key]), id).toEqual(modifiers(ja.help[key]));
      }
      for (const subcommand of ["init", "types", "run", "debug"]) {
        expect(msg.macro.usage, id).toContain(`npm run macro -- ${subcommand}`);
      }
      expect(msg.macro.usage, id).toContain("--slow");
      const unknown = msg.macro.unknownType("x", "?");
      for (const type of COLUMN_TYPES) expect(unknown, id).toContain(type);
      expect(msg.macroTypes.macro, id).toContain("export default function (book: Book): void");
    }
  });

  it("長文の貼り付けは切り取りと区別し、置換件数は単数と複数を区別する", async () => {
    await setLocale("en");
    expect(msg.app.truncatePaste).toBe("Truncate and paste");
    expect(msg.app.replaced("1")).toBe("Replaced 1 cell");
    expect(msg.app.replaced("2")).toBe("Replaced 2 cells");
    await setLocale("fr");
    expect(msg.app.truncatePaste).toBe("Tronquer et coller");
    expect(msg.app.replaced("1")).toBe("1 cellule remplacée");
    expect(msg.app.replaced("2")).toBe("2 cellules remplacées");
  });

  it("言語を変えると msg と locale が入れ替わる", async () => {
    expect(msg.ribbon.tabs.actions).toBe("操作");
    await setLocale("fr");
    expect(locale).toBe("fr");
    expect(msg.ribbon.tabs.actions).toBe("Actions");
    await setLocale("ja");
    expect(msg.ribbon.tabs.actions).toBe("操作");
  });

  it("ブラウザの言語から、訳がそろった言語を選ぶ。合わなければ英語（英語がまだなら日本語）", () => {
    expect(detectLocale(["fr-CA", "en-US"])).toBe("fr");
    expect(detectLocale(["zh-TW"])).toBe("zh");
    expect(detectLocale(["de-DE", "ja-JP"])).toBe("de");
    expect(detectLocale(["pt-BR", "ja-JP"])).toBe("ja");
    expect(detectLocale(["pt-BR"])).toBe("en");
    expect(detectLocale(["de-DE"], ["ja"])).toBe("ja");
    expect(detectLocale(["en-US"], ["ja"])).toBe("ja");
  });

});

/** 使ってよい括弧。キーを書く括弧（開発者の決定）と、正規表現の書き方（(a+)+） */
const ALLOWED_PARENS = ["common.withKey", "find.previousTitle", "find.nextTitle", "find.closeTitle", "check.nestedRepeat"];

/** 表の文言を1つずつ渡す。関数の文言は、文字として書いてある所だけにする */
function eachText(value: unknown, visit: (text: string, path: string) => void, path = "", includeFunctions = true): void {
  if (!includeFunctions && typeof value === "function") return;
  if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value)) eachText(v, visit, path ? `${path}.${k}` : k, includeFunctions);
  } else visit(typeof value === "function" ? literalText(String(value)) : String(value), path);
}

/** 関数の文言から、文字として書いてある所だけを取り出す。埋め込む値（${…}）は「…」にする */
function literalText(source: string): string {
  let out = "";
  const code = (from: number, end: string): number => {
    let i = from;
    while (i < source.length && source[i] !== end) {
      const c = source[i]!;
      if (c === "`" || c === '"' || c === "'") i = text(i + 1, c);
      else if (c === "{") i = code(i + 1, "}");
      else i++;
    }
    return i + 1;
  };
  const text = (from: number, quote: string): number => {
    let i = from;
    while (source[i] !== quote) {
      if (source[i] === "\\") {
        out += source[i + 1] === "n" ? "\n" : source[i + 1];
        i += 2;
      } else if (quote === "`" && source.startsWith("${", i)) {
        out += "…";
        i = code(i + 2, "}");
      } else out += source[i++];
    }
    out += "\n";
    return i + 1;
  };
  code(0, "");
  return out;
}

/** 括弧書きか。SUM([金額]) や column(s) のように前の文字に続く半角の括弧、`…` で囲んだ数式、マクロの function (book) は数えない */
const hasParens = (text: string) => /（|(^|\s)(?<!function )\(/.test(text.replace(/`[^`]*`/g, ""));

describe("括弧書きの説明", () => {
  it("見分け方：全角の括弧と、空白のあとの半角の括弧を数える。数式の書き方とコードの括弧は数えない", () => {
    expect(["保存（上書き）", "Save (overwrite)", "(empty)"].map(hasParens)).toEqual([true, true, true]);
    expect(["SUM([金額])", "3 column(s)", "`[単価] * (1 + {税率})`", "export default function (book: Book): void"].map(hasParens)).toEqual([false, false, false, false]);
    expect(literalText('(n) => (n ? `${n.map((x) => `「${x}」`).join("、")} rows (max)` : "none")')).toBe("…「…」\n、\n rows (max)\nnone\n");
  });

  it("画面の文言に、括弧書きの説明を足さない", async () => {
    const found: string[] = [];
    for (const id of languages) {
      await setLocale(id);
      const check = (text: string, path: string) => {
        if (!ALLOWED_PARENS.includes(path) && hasParens(text)) found.push(`${id}：${path}`);
      };
      eachText(msg, check);
      eachText(scriptTexts(), check);
    }
    expect(found).toEqual([]);
  });
});

/** 定着した言葉の置き換えか。「バージョン」の意味の「版」と、絞り込みの「じょうご」。「開発版」のように定着した言い方は数えない */
const hasReplacedWord = (text: string) => /じょうご|(?<!公開|開発|正式|最新|日本語|英語)版/.test(text);

describe("定着した言葉", () => {
  it("日本語の画面の文言で、定着した言葉を別の言葉に置き換えない。操作を探すための言葉は除く", () => {
    expect(["新しい版があります", "じょうごを押す", "英語版もあります", "バージョン"].map(hasReplacedWord)).toEqual([true, true, false, false]);
    const found: string[] = [];
    const check = (text: string, path: string) => {
      if (!path.endsWith("Keywords") && hasReplacedWord(text)) found.push(path);
    };
    eachText(ja, check);
    eachText(scriptTexts(), check);
    expect(found).toEqual([]);
  });
});

describe("言語と Excel 形式のフォント", () => {
  it("日本語の画面では BIZ UDゴシック、ほかの言語では Noto Sans Mono で書き出す", async () => {
    const { recommendedFont } = await import("../../engine/io/excel/xlsx");
    expect(recommendedFont().name).toBe("BIZ UDゴシック");
    for (const id of translations) {
      await setLocale(id);
      expect(recommendedFont(), id).toMatchObject({ name: "Noto Sans Mono", charset: 0 });
    }
  });
});

describe("新しく作るテーブル・列・定数の名前", () => {
  it.each([
    ["de", "Tabelle1", "Spalte1", "Konstante1"],
    ["it", "Tabella1", "Colonna1", "Costante1"],
    ["ko", "테이블1", "열1", "상수1"],
    ["es", "Tabla1", "Columna1", "Constante1"],
  ] as const)("%s の既定名は日本語に戻した後も見分けられる", async (id, table, column, constant) => {
    await setLocale(id);
    expect([defaultTableName(1), defaultColumnName(1), defaultConstantName(1)]).toEqual([table, column, constant]);
    const copy = copiedTableName(table);
    await setLocale("ja");
    expect(isDefaultTableName(table)).toBe(true);
    expect(isDefaultTableName(copy)).toBe(true);
    expect(isDefaultColumnName(column)).toBe(true);
  });

  it("今の言語の名前で作り、作ったときの名前のままかは、どの言語の名前でも見分ける", async () => {
    expect([defaultTableName(3), defaultColumnName(2), defaultConstantName(1), copiedTableName("テーブル2")]).toEqual(["テーブル3", "列2", "定数1", "テーブル2のコピー"]);
    await setLocale("en");
    expect([defaultTableName(3), defaultColumnName(2), defaultConstantName(1), copiedTableName("Table2")]).toEqual(["Table3", "Column2", "Constant1", "Table2 copy"]);
    await setLocale("ja");
    for (const name of ["テーブル1", "テーブル2のコピー (2)", "Table1", "Table1 copy", "表1 副本", "Tableau1 copie (3)"]) expect(isDefaultTableName(name), name).toBe(true);
    for (const name of ["売上", "テーブル", "Table1x", "テーブル1 copy2"]) expect(isDefaultTableName(name), name).toBe(false);
    for (const name of ["列1", "Column12", "Colonne3"]) expect(isDefaultColumnName(name), name).toBe(true);
    for (const name of ["列", "金額", "Column"]) expect(isDefaultColumnName(name), name).toBe(false);
  });
});

describe("計算エンジンの言葉", () => {
  it("誤りと元に戻す操作の名前は、読むたびに今の言語の表から引く", async () => {
    const wb = new Workbook(() => ({ currentYear: 2026 }));
    const tableId = wb.createTable();
    await setLocale("en");
    expect(() => wb.renameTable(tableId, " ")).toThrow("Enter a table name");
    wb.addRows(tableId, 0, 2);
    expect(wb.history.undoLabel).toBe("Add 2 Rows");
  });
});

describe("新しく作る列の幅", () => {
  it("名前が見出しに収まる幅にする。日本語の「列1」は今までどおり 120px", async () => {
    const wb = new Workbook(() => ({ currentYear: 2026 }));
    const width = (tableId: string) => wb.table(tableId).columns.map((c) => c.meta.width);
    expect(width(wb.createTable())).toEqual([120]);
    for (const id of translations) {
      await setLocale(id);
      const name = defaultColumnName(1);
      const tableId = wb.createTable();
      const column = wb.table(tableId).columns[0]!.meta;
      expect(column.name).toBe(name);
      // 左の余白と型のアイコン 34px ＋ 列名 ＋ 絞り込み用の領域 20px ＋ 余白と線 5px
      if (id === "zh" || id === "ko") expect(column.width).toBe(120);
      else expect(column.width).toBeGreaterThanOrEqual(34 + name.length * 8 + 20 + 5);
    }
  });
});
