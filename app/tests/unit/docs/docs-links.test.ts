import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// 文書に書いたものが実際にあるかを確かめる：npm のコマンド、ページの中のリンク、ほかのファイルとその見出しへのリンク、画像。
// コマンドは動かさず、名前が package.json にあるかだけを見る。https:// のリンクは見に行かない。
// 見つからないものは「ファイル：もの」の形で並べて落とす

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** 動画は git に入れず、公開版のビルドが Releases から取ってくるので、手元や CI にはないことがある */
const NOT_IN_GIT = new Set(["intro-ja.mp4", "intro-en.mp4"].map((file) => join("site/videos", file)));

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
      const path = join(dirname(file), decodeURIComponent(target.replace(/[?#].*$/, "")));
      if (NOT_IN_GIT.has(path)) return false;
      const to = open(path);
      if (to === null) return true;
      const hash = target.split("#")[1];
      return !!hash && !idsOf(path, to).has(decodeURIComponent(hash));
    })
    .map((target) => `${file}：${target}`);
}

const scriptsOf = (path: string) => Object.keys((JSON.parse(read(path)) as { scripts: Record<string, string> }).scripts);
const SAMPLE_DOCS = ["site/samples/README.md", "site/samples/macros/README.md"];
const HANDBOOK = ["docs/handbook/index.html", "docs/handbook/philosophy.html", "docs/handbook/enterprise.html"];
const DESIGN_INDEX = "docs/design/README.md";
const DESIGN = readdirSync(join(ROOT, "docs/design"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => `docs/design/${name}`);
const MARKETING = readdirSync(join(ROOT, "docs/marketing"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => `docs/marketing/${name}`);
const KIT = readdirSync(join(ROOT, "docs/kit"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
const AGENT_INSTRUCTIONS = readdirSync(join(ROOT, ".agents"), { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => `.agents/${entry.name}`);
const APP = scriptsOf("app/package.json");

describe("文書に書いたコマンドがある", () => {
  // どの文書も、app/ の中で打つコマンドを書く
  it.each(["README.md", "app/README.md", ...SAMPLE_DOCS, ".claude/CLAUDE.md", ...HANDBOOK, ...DESIGN, ...MARKETING])("%s のコマンドは、app/ の中で打てる", (file) => {
    expect(missingScripts(file, read(file), APP)).toEqual([]);
  });

  it("ないコマンドを、ファイルの名前と一緒に見つける", () => {
    expect(missingScripts("README.md", "`npm run dev`、`npm run nothing`、`npm run nothing`", ["dev"])).toEqual(["README.md：npm run nothing"]);
  });
});

describe("文書のリンクと画像の行き先がある", () => {
  it.each([
    "README.md",
    ".claude/CLAUDE.md",
    "AGENTS.md",
    ...AGENT_INSTRUCTIONS,
    "app/README.md",
    ...DESIGN,
    ...MARKETING,
    ...SAMPLE_DOCS,
    "docs/CHANGELOG.md",
    ...KIT,
    ...HANDBOOK,
    "site/about/index.html",
    "site/about/en/index.html",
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
    const toc = read(DESIGN_INDEX).split(/^## 目次\s*$/m)[1] ?? "";
    const links = targetsOf(DESIGN_INDEX, toc).map((target) => posix.join(posix.dirname(DESIGN_INDEX), target.replace(/#.*$/, "")));
    expect(DESIGN.filter((file) => file !== DESIGN_INDEX && !links.includes(file))).toEqual([]);
  });
});
