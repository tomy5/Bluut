import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FUNCTION_NAMES } from "../../../src/engine/formula/compile";
import { READY_LOCALES } from "../../../src/shared/i18n";
import { DEFAULT_NAMES } from "../../../src/shared/i18n/defaultNames";
import { MAX_TABLES, MAX_CONSTANTS } from "../../../src/shared/schema";
import { MAX_TEXT_LENGTH } from "../../../src/shared/textLimit";

// 文書に書いたものが実際にあるかを確かめる：npm のコマンド、ページの中のリンク、ほかのファイルとその見出しへのリンク、画像。
// コマンドは動かさず、名前が package.json にあるかだけを見る。https:// のリンクは見に行かない。
// 見つからないものは「ファイル：もの」の形で並べて落とす

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** 動画は git に入れず、公開版のビルドが Releases から取ってくるので、手元や CI にはないことがある */
const NOT_IN_GIT = new Set(["intro-ja.mp4", "intro-en.mp4"].map((file) => posix.join("site/videos", file)));

/** 文書に書いた npm run のコマンドのうち、package.json にないもの */
function missingScripts(file: string, text: string, scripts: readonly string[]): string[] {
  const names = [...text.matchAll(/npm run ([a-z][a-z0-9:-]*)/g)].map((m) => m[1]!);
  return [...new Set(names)].filter((name) => !scripts.includes(name)).map((name) => `${file}：npm run ${name}`);
}

/** GitHub が見出しに付ける id（記号を除き、空白を - にする） */
const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");

/** 文書の中の、リンクと画像の行き先。コードの中のものは除く */
function targetsOf(file: string, text: string): string[] {
  if (file.endsWith(".css")) {
    return [...text.matchAll(/@import\s+["']([^"']+)["']/g)].map(m => m[1]!);
  }
  if (file.endsWith(".html")) {
    const html = text.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, "");
    return [...html.matchAll(/\s(?:href|src|poster)="([^"]+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&"));
  }
  const prose = text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
  return [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
}

/** ページの中で、リンクの行き先になれる id */
function idsOf(file: string, text: string): Set<string> {
  if (file.endsWith(".html")) return new Set([...text.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
  const prose = text.replace(/^```[\s\S]*?^```/gm, "");
  return new Set([...prose.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!)));
}

/** リンクの行き先を開く。なければ null。フォルダと、見出しのないファイルは空の文字 */
function open(path: string): string | null {
  const full = join(ROOT, path);
  if (!existsSync(full)) return null;
  return /\.(html|md)$/.test(path) && statSync(full).isFile() ? readFileSync(full, "utf8") : "";
}

/** 行き先のないリンクと、ファイルのない画像 */
function brokenLinks(file: string, text: string, open: (path: string) => string | null): string[] {
  const ids = idsOf(file, text);
  return targetsOf(file, text)
    .filter((target) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return false; // https:・mailto:・data: など
      if (target === "#") return false;
      if (target.startsWith("#")) return !ids.has(decodeURIComponent(target.slice(1)));
      const path = posix.join(posix.dirname(file), decodeURIComponent(target.replace(/[?#].*$/, "")));
      if (NOT_IN_GIT.has(path)) return false;
      const to = open(path);
      if (to === null) return true;
      const hash = target.split("#")[1];
      return !!hash && !idsOf(path, to).has(decodeURIComponent(hash));
    })
    .map((target) => `${file}：${target}`);
}

const scriptsOf = (path: string) => Object.keys((JSON.parse(read(path)) as { scripts: Record<string, string> }).scripts);
/** 検査対象の追加漏れを避ける。リンクと同じ区切りで扱い、環境によらず同じ順で検査する。 */
function documents(folder: string, extension = ".md") {
  return readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

const DESIGN_INDEX = "docs/design/README.md";
const DESIGN = documents("docs/design");
const DESKTOP_README = "app/desktop/README.md";
const COMMAND_DOCS = [
  "README.md", "app/README.md", DESKTOP_README,
  ...documents("docs").filter(file => file !== "docs/CHANGELOG.md"),
  ...documents("site/samples"), ...documents("site/handbook", ".html"),
];
const WEB = scriptsOf("app/web/package.json");
const DESKTOP = scriptsOf("app/desktop/package.json");

it("現行の製品ドキュメントと参照先に旧製品名を残さない", () => {
  const leftovers = COMMAND_DOCS.flatMap((file) => read(file).split("\n")
    .flatMap((line, i) => /frogel/i.test(line) ? [`${file}:${i + 1}`] : []));
  expect(leftovers).toEqual([]);
});

describe("文書に書いたコマンドがある", () => {
  it.each(COMMAND_DOCS)("%s のコマンドが package.json にある", (file) => {
    // デスクトップ版は Web 版をビルドしてからパッケージ化する。
    const scripts = file === DESKTOP_README ? [...WEB, ...DESKTOP] : WEB;
    expect(missingScripts(file, read(file), scripts)).toEqual([]);
  });

  it("ないコマンドを、ファイルの名前と一緒に見つける", () => {
    expect(missingScripts("README.md", "`npm run dev`、`npm run nothing`、`npm run nothing`", ["dev"])).toEqual(["README.md：npm run nothing"]);
  });
});

describe("文書のリンクと画像の行き先がある", () => {
  it.each([
    ...COMMAND_DOCS,
    "AGENTS.md",
    ...documents(".agents"),
    ".github/SECURITY.md",
    "docs/CHANGELOG.md",
    ...documents("site/about", ".html"),
    ...documents("site/about", ".css"),
    ...documents("site/handbook", ".css"),
  ])("%s", (file) => {
    expect(brokenLinks(file, read(file), open)).toEqual([]);
  });

  it("行き先のないリンクと、ない画像を見つける。外のページ・公開時に取得する動画・コードの中のものは見ない", () => {
    const html = '<h2 id="a">A</h2><a href="#a">1</a><a href="#b">2</a><img src="images/no.png"><video src="../videos/intro-ja.mp4" poster="../videos/missing.jpg"></video><a href="https://example.com/x">3</a>';
    expect(brokenLinks("site/about/x.html", html, () => null)).toEqual(["site/about/x.html：#b", "site/about/x.html：images/no.png", "site/about/x.html：../videos/missing.jpg"]);
    const md = "## 作り（v0.1 のあと）\n[1](#作りv01-のあと) [2](#ない) [3](no.md) [4](yes.md#x) [5](yes.md#y) `[6](code.md)`\n";
    expect(brokenLinks("docs/x.md", md, (path) => (path === "docs/yes.md" ? "# x\n" : null))).toEqual(["docs/x.md：#ない", "docs/x.md：no.md", "docs/x.md：yes.md#y"]);
  });
});

describe("設計書の本文が、GitHub で読める形に分かれている", () => {
  // 1つのファイルが大きすぎると、GitHub は整形せずに元の文字のまま出す。正確な境目は分からないので、余裕を見た大きさにしてある
  it.each(DESIGN)("%s は 60KB まで", (file) => {
    expect(statSync(join(ROOT, file)).size).toBeLessThanOrEqual(60 * 1024);
  });

  it("どの章も、入口の目次からたどれる", () => {
    const toc = read(DESIGN_INDEX).split(/^## 目次\s*$/m)[1]?.split(/^## /m)[0] ?? "";
    const links = targetsOf(DESIGN_INDEX, toc).map((target) => posix.join(posix.dirname(DESIGN_INDEX), target.replace(/#.*$/, "")));
    expect(DESIGN.filter((file) => file !== DESIGN_INDEX && !links.includes(file))).toEqual([]);
  });
});

/** 対象節の最初の表。後続の節で同じ項目に触れていても、一覧からの欠落は検出する。 */
function designRows(file: string, heading: string): string[][] {
  const lines = read(file).split(/\r?\n/);
  const start = lines.indexOf(heading);
  expect(start, file + " " + heading).toBeGreaterThanOrEqual(0);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    if (line.startsWith("|")) rows.push(line.slice(1, -1).split("|").map(s => s.trim()));
    else if (rows.length) break;
  }
  return rows.slice(2);
}

describe("設計書とハンドブックの仕様を実装と照合する", () => {
  it("関数の分類表とリファレンスの見出し・リンク先が組み込み関数と一致する", () => {
    // MIN・MAX は数値と集計の両方に分類される。リファレンスには各関数を1回ずつ載せる。
    const rows = designRows("docs/design/formula.md", "## 関数");
    const names = rows.flatMap(row => row[1]!.split("、").map(name => name.trim()));
    expect([...new Set(names)].sort()).toEqual(FUNCTION_NAMES);
    const reference = read("site/handbook/formulas.html");
    const entries = [...reference.matchAll(/<tr\s+id="fn-([^"]+)">\s*<td>\s*<code>(\w+)\(/g)];
    expect(entries.map(m => m[2]!).sort()).toEqual(FUNCTION_NAMES);
    for (const [, id, name] of entries) expect(id).toBe(name!.toLowerCase());
  });

  it("表示言語ごとの既定名の例が、選択可能な言語と一致する", () => {
    const labels = new Intl.DisplayNames("ja", { type: "language" });
    const examples = READY_LOCALES.map(id => {
      const { table, column, constant } = DEFAULT_NAMES[id];
      return [labels.of(id), table + "1", column + "1", constant + "1"];
    });
    const rows = designRows("docs/design/languages.md", "### 新しく作るテーブル・列・定数の名前");
    expect(rows.sort()).toEqual(examples.sort());
  });

  it("テキスト・テーブル・定数の上限が設計値と一致する", () => {
    const data = read("docs/design/data-model.md");
    const workbook = read("docs/design/workbook.md");
    const limit = data.split(/\r?\n/).find(line => line.includes("`MAX_TEXT_LENGTH`"));
    expect(limit).toContain("1セル" + MAX_TEXT_LENGTH / 10_000 + "万字");
    expect(workbook).toContain("テーブルは" + MAX_TABLES + "個");
    expect(workbook).toContain("定数は" + MAX_CONSTANTS + "個");
  });

  it("7つの条件ごとに検証用のテストと詳細設計を参照できる", () => {
    const rows = designRows(DESIGN_INDEX, "## 必ず守る条件");
    expect(rows).toHaveLength(7);
    for (const [condition, check, detail] of rows) {
      expect(targetsOf(DESIGN_INDEX, check!), condition).toContainEqual(expect.stringMatching(/\.(test|spec)\.ts$/));
      expect(targetsOf(DESIGN_INDEX, detail!), condition).toContainEqual(expect.stringMatching(/^[\w-]+\.md(#.*)?$/));
    }
  });
});
