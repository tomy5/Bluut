// Git の履歴から日別グラフと日別・時間別の詳細 CSV を out/ に出力する。
// 集計時点と対象は docs/design/architecture.md を参照。

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDate } from "../packaging/buildDate.ts";

const groups = {
  app: "アプリ本体", tests: "テスト", docs: "ドキュメント",
  tools: "開発・配布ツール", media: "広報・サンプル",
};
type Group = keyof typeof groups;

/** 詳細 CSV の分類とグラフの対応。 */
export const CATEGORIES = [
  { id: "engine", label: "engine", group: "app" },
  { id: "grid", label: "grid", group: "app" },
  { id: "app", label: "app", group: "app" },
  { id: "shared", label: "shared", group: "app" },
  { id: "cli", label: "cli", group: "app" },
  { id: "vscode", label: "vscode", group: "app" },
  { id: "macro", label: "macro", group: "app" },
  { id: "desktop", label: "desktop", group: "app" },
  { id: "unit", label: "単体テスト", group: "tests" },
  { id: "e2e", label: "E2E", group: "tests" },
  { id: "perf", label: "性能テスト", group: "tests" },
  { id: "fixtures", label: "テストデータ", group: "tests" },
  { id: "docs", label: "docs", group: "docs" },
  { id: "tools", label: groups.tools, group: "tools" },
  { id: "media", label: groups.media, group: "media" },
] as const;

export type Category = (typeof CATEGORIES)[number]["id"];

/** 言語。CSV では分類の行の後ろに、この順で並べる。表にない拡張子の文字のファイルは「その他」 */
export const LANGUAGES = [
  { id: "typescript", label: "TypeScript", extensions: ["ts", "tsx"] },
  { id: "css", label: "CSS", extensions: ["css"] },
  { id: "html", label: "HTML", extensions: ["html"] },
  { id: "markdown", label: "Markdown", extensions: ["md"] },
  { id: "other", label: "その他", extensions: [] },
] as const;

export type Language = (typeof LANGUAGES)[number]["id"];

/** パスの拡張子から言語を決める */
export function languageOf(path: string): Language {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  return LANGUAGES.find((l) => (l.extensions as readonly string[]).includes(extension))?.id ?? "other";
}

/** 初期の src/、旧 app/src/、現在の app/web/src/ を同じ基準で数える。 */
export function classify(path: string): Category | null {
  const file = path.replace(/^app\/(?:web\/)?/, "");
  if (/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/i.test(file)
    || /(^|\/)([^/]*[-_.])?(licen[cs]e|notice|ofl)(\.(txt|md|html))?$/i.test(file)
    || /\.(svgz?|png|jpe?g|gif|webp|avif|ico|icns|woff2?|ttf|otf|mp4|webm|bluut)$/i.test(file)) return null;
  // 公開場所の移動で過去と分類が変わらないよう、ハンドブックは文書に数える。
  if (file.startsWith("site/handbook/")) return "docs";
  if (/^(site|samples|docs\/(about|videos|marketing)|videos|video-production|tools\/media|tests\/(docs|screenshots))\//.test(file)) return "media";
  if (/\.md$/i.test(file) || file.startsWith("docs/")) return "docs";
  if (file.startsWith("tests/e2e/")) return "e2e";
  if (/^(tests\/perf|bench)\//.test(file)) return "perf";
  if (file.startsWith("tests/fixtures/")) return "fixtures";
  if (file.startsWith("tests/unit/") || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return "unit";
  if (file.startsWith("desktop/src/")) return "desktop";
  if (/^desktop\/(main|display|files|help|preload|updates)\.cjs$/.test(file)) return "desktop";
  for (const dir of ["engine", "grid", "shared", "cli", "vscode", "macro"] as const) {
    if (file.startsWith("src/" + dir + "/")) return dir;
  }
  if (/^(src|public)\//.test(file) || file === "index.html") return "app";
  return "tools";
}

/** 文字のファイルなら空行を除いた行数、文字でない（先頭 8000 バイトに 0 のバイトがある）なら null */
export function countLines(content: Uint8Array): number | null {
  if (content.subarray(0, 8000).includes(0)) return null;
  let lines = 0;
  for (const line of new TextDecoder().decode(content).split("\n")) {
    if (line.trim() !== "") lines++;
  }
  return lines;
}

/** コミットとその時刻（「2026-12-12 13:57:29」） */
type Commit = { time: string; commit: string };

/** git log の「日付 時刻 コミット」の行（新しい順）を、古い順に並べる。同じ秒のコミットがあるので、日時では並べ替えず git の順を逆にする */
export function parseCommits(log: string): Commit[] {
  const commits: Commit[] = [];
  for (const line of log.split("\n")) {
    const [date, time, commit] = line.trim().split(" ");
    if (date && time && commit) commits.push({ time: `${date} ${time}`, commit });
  }
  return commits.reverse();
}

/** 区切り（keyOf が返す文字）ごとに、最後のコミットを選び、区切りの順に並べる。keyOf が null を返したものは除く */
function lastPer(commits: Commit[], keyOf: (time: string) => string | null): Commit[] {
  const last = new Map<string, Commit>();
  for (const commit of commits) {
    const key = keyOf(commit.time);
    if (key !== null) last.set(key, commit);
  }
  return [...last].sort(([a], [b]) => a.localeCompare(b)).map(([, commit]) => commit);
}

/** 日ごとの、最後のコミット */
export function lastPerDay(commits: Commit[]): Commit[] {
  return lastPer(commits, (time) => time.slice(0, 10));
}

/**
 * today（「2026-12-12」）の0時から lastHour 時までの1時間ごとに、その時間の終わりの時点のコミットを選ぶ。
 * 時刻は「2026-12-12 09:00」。コミットのない時間は前の状態を引き継ぐ。まだコミットが1つもない時間は作らない
 */
export function statePerHour(commits: Commit[], today: string, lastHour: number): Commit[] {
  const hours: Commit[] = [];
  let at = -1;
  for (let hour = 0; hour <= lastHour; hour++) {
    const key = `${today} ${String(hour).padStart(2, "0")}`;
    // commits は古い順なので、この時間の終わりまでのコミットを順に進める
    while (at + 1 < commits.length && commits[at + 1]!.time.slice(0, 13) <= key) at++;
    if (at >= 0) hours.push({ time: `${key}:00`, commit: commits[at]!.commit });
  }
  return hours;
}

/** グラフは初日から今日までを等間隔に並べる。日付だけを UTC で進め、実行環境の夏時間に依存しない。 */
export function chartDays(commits: Commit[], today: string): Commit[] {
  const daily = lastPerDay(commits);
  if (!daily.length) return [];
  const end = new Date(today);
  const rows: Commit[] = [];
  let i = 0;
  for (const day = new Date(daily[0]!.time.slice(0, 10)); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    const time = day.toISOString().slice(0, 10);
    if (daily[i + 1]?.time.slice(0, 10) === time) i++;
    rows.push({ time, commit: daily[i]!.commit });
  }
  return rows;
}

/** この PC の時刻での日付（「2026-12-12」） */
export function localDate(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

type Count = { files: number; lines: number };
/** 1つのコミットの時点の数。分類ごとと言語ごと（数えるファイルは同じなので、合計は同じになる） */
export type CommitCounts = Commit & { categories: Record<Category, Count>; languages: Record<Language, Count> };

/** CSV の文字列（BOM 付き。Excel でも文字化けしないように）。1つの種類が1行で、分類のあとに言語。ファイルのない種類は書かない */
export function toCsv(commits: CommitCounts[]): string {
  const rows = [["日時", "コミット", "種類", "ファイル数", "行数"]];
  for (const c of commits) {
    const counts = [
      ...CATEGORIES.map(({ id, label }) => ({ label, count: c.categories[id] })),
      ...LANGUAGES.map(({ id, label }) => ({ label: `言語：${label}`, count: c.languages[id] })),
    ];
    for (const { label, count } of counts) {
      if (count.files > 0) rows.push([c.time, c.commit, label, String(count.files), String(count.lines)]);
    }
  }
  return "\uFEFF" + rows.map((cells) => cells.join(",")).join("\r\n") + "\r\n";
}

/** git cat-file --batch でファイルの内容を読み、ファイルごとの行数（文字でなければ null）を返す */
async function readLineCounts(root: string, blobs: string[]): Promise<Map<string, number | null>> {
  const counts = new Map<string, number | null>();
  if (blobs.length === 0) return counts;
  const child = spawn("git", ["-C", root, "cat-file", "--batch"], { stdio: ["pipe", "pipe", "inherit"] });
  const chunks: Buffer[] = [];
  child.stdout.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`git cat-file が失敗しました（${code}）`))));
  });
  child.stdin.end(blobs.join("\n") + "\n");
  await done;
  const out = Buffer.concat(chunks);
  // 1件ごとに「<sha> blob <バイト数>\n<ファイル内容>\n」
  let at = 0;
  for (const blob of blobs) {
    const headerEnd = out.indexOf(0x0a, at);
    const [sha, type, size] = out.subarray(at, headerEnd).toString().split(" ");
    if (sha !== blob || type !== "blob") throw new Error(`git cat-file の出力が読めません：${out.subarray(at, headerEnd).toString()}`);
    const start = headerEnd + 1;
    const end = start + Number(size);
    counts.set(blob, countLines(out.subarray(start, end)));
    at = end + 1;
  }
  return counts;
}

type Snapshot = CommitCounts & { totals: Record<Group, Count> };

async function writeCharts(prefix: string, days: Snapshot[]) {
  if (!days.length) return;
  const keys = Object.keys(groups) as Group[];
  const header = ["日付（日本時間）", "コミット", ...keys.flatMap(k => [groups[k] + " ファイル数", groups[k] + " 行数"])];
  const rows = days.map(({ time, commit, totals }) => [
    time, commit, ...keys.flatMap(k => [totals[k].files, totals[k].lines]),
  ]);
  writeFileSync(prefix + ".csv", "\uFEFF" + [header, ...rows].map(row => row.join(",")).join("\r\n") + "\r\n");
  const template = readFileSync(new URL("./stats.html", import.meta.url), "utf8");
  const html = template.replace("/*DATA*/", JSON.stringify({ labels: Object.values(groups), rows }));
  writeFileSync(prefix + ".html", html);
  console.log(`日別グラフと集計データを出力しました：${prefix}.html / .csv`);

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ headless: true }).catch((cause: unknown) => {
    throw new Error("PNG を生成できません。Playwright の Chromium を npx playwright install chromium で準備してください。", { cause });
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1140, height: 960 }, deviceScaleFactor: 2 });
    await page.setContent(html);
    await page.locator("svg").first().waitFor({ timeout: 5000 });
    await page.locator("#picture").screenshot({ path: prefix + ".png" });
    console.log(`日別グラフの画像を出力しました：${prefix}.png`);
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
  const commits = parseCommits(git("log", "--format=%cd %h", "--date=format-local:%Y-%m-%d %H:%M:%S"));
  const lineCounts = new Map<string, number | null>();
  // 同じコミットを、いくつもの時間で数えるので、数えた結果を覚えておく
  const counted = new Map<string, Omit<Snapshot, "time" | "commit">>();
  const count = async ({ time, commit }: Commit): Promise<Snapshot> => {
    const known = counted.get(commit);
    if (known) return { time, commit, ...known };
    process.stdout.write(`\r${time} を数えています…`);
    const files: { blob: string; category: Category; language: Language }[] = [];
    for (const entry of git("ls-tree", "-r", "-z", commit).split("\0")) {
      // 「<mode> <type> <sha>\t<path>」
      const tab = entry.indexOf("\t");
      if (tab < 0) continue;
      const [, type, blob] = entry.slice(0, tab).split(" ");
      const path = entry.slice(tab + 1);
      const category = classify(path);
      if (type === "blob" && blob && category) files.push({ blob, category, language: languageOf(path) });
    }
    const unread = [...new Set(files.map((f) => f.blob))].filter((b) => !lineCounts.has(b));
    for (const [blob, lines] of await readLineCounts(root, unread)) lineCounts.set(blob, lines);
    const categories = Object.fromEntries(CATEGORIES.map((c) => [c.id, { files: 0, lines: 0 }])) as Record<Category, Count>;
    const languages = Object.fromEntries(LANGUAGES.map((l) => [l.id, { files: 0, lines: 0 }])) as Record<Language, Count>;
    const totals = Object.fromEntries(Object.keys(groups).map(k => [k, { files: 0, lines: 0 }])) as Snapshot["totals"];
    for (const f of files) {
      const lines = lineCounts.get(f.blob);
      if (lines == null) continue;
      for (const count of [categories[f.category], languages[f.language]]) {
        count.files++;
        count.lines += lines;
      }
    }
    for (const { id, group } of CATEGORIES) {
      totals[group].files += categories[id].files;
      totals[group].lines += categories[id].lines;
    }
    counted.set(commit, { categories, languages, totals });
    return { time, commit, categories, languages, totals };
  };
  const countAll = async (targets: Commit[]): Promise<Snapshot[]> => {
    const rows: Snapshot[] = [];
    for (const target of targets) rows.push(await count(target));
    return rows;
  };
  const days = await countAll(lastPerDay(commits));
  const now = new Date();
  const hours = await countAll(statePerHour(commits, localDate(now), now.getHours()));
  mkdirSync(`${root}/out`, { recursive: true });
  writeFileSync(`${root}/out/stats.csv`, toCsv(days));
  writeFileSync(`${root}/out/stats-today.csv`, toCsv(hours));
  process.stdout.write(`\r${days.length}日分を ${root}/out/stats.csv に書きました\n`);
  console.log(hours.length > 0 ? `今日の${hours.length}時間分を ${root}/out/stats-today.csv に書きました` : `今日のコミットはまだないので、${root}/out/stats-today.csv は見出しだけです`);
  const last = days.at(-1);
  if (last) {
    const show = (label: string, c: Count) => `${label} ${c.files}ファイル・${c.lines}行`;
    console.log(`${last.time}：` + (Object.keys(groups) as Group[]).map(k => show(groups[k], last.totals[k])).join("、"));
    console.log(`言語別：` + LANGUAGES.filter((l) => last.languages[l.id].files > 0).map((l) => show(l.label, last.languages[l.id])).join("、"));
  }
  // マージ前の別ブランチの作業を、その日の本体の状態として表示しない。
  const history = execFileSync("git", ["log", "--first-parent", "--format=%cd %h", "--date=format-local:%Y-%m-%d %H:%M:%S"], {
    cwd: root, encoding: "utf8", env: { ...process.env, TZ: "Asia/Tokyo" },
  });
  const today = buildDate(now);
  await writeCharts(root + "/out/stats-categories", await countAll(chartDays(parseCommits(history), today)));
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error(`\n数えられませんでした：${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
