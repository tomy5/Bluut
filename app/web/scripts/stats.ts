// コードの量の推移を数える。git の履歴から、その時点のファイル数と行数を分類ごとに数え、既存の CSV と日別グラフを out/ に出力する。
//   out/stats.csv        1日ごと（その日の最後のコミット）
//   out/stats-today.csv  今日の1時間ごと（0時から今の時間まで。それぞれの時間の終わりの時点）。打つたびに、その日の分で上書きする
// 作業中のファイルには触れず、git から直接読む（取り出し・ブランチの切り替えはしない）。
//
//   npm run stats
//
// 集計の範囲と出力形式
// - 列は 日時・コミット・種類・ファイル数・行数 の5つだけにし、1つの種類を1行にして縦に並べる。種類ごとに列を分けると、横に長くて読めないため
// - stats.csv の日時は、数えたコミットの実際の時刻。ファイルが1つもない種類の行は作らない
// - 行数は空行（空白だけの行も）を数えない
// - *.test.ts(x) は置き場所によらず「単体テスト」に数え、engine などには入れない
// - docs は docs/・site/（site/samples/ を除く）と、前の置き場の app/docs/ をまとめる。写真などの文字でないファイルは、どの分類でも数えない
// - どの分類にも入らないファイル（app/web/src/main.tsx、app/web/src/pwa/、app/web/tests/perf など）は数えない
// - 日付と時間はコミットした時刻（committer date）を、この PC の時刻で区切る。stats.csv では、コミットのない日の行は作らない
// - 1コミットを1行にすると行が多すぎるので、日ごとと、今日の1時間ごとに分ける
// - stats-today.csv は、0時から今の時間まで、どの時間も行を作る（2026-12-13）。日時は「2026-12-13 09:00」の形で、
//   その時間の終わりの時点を数える。コミットのない時間は、前の状態を引き継ぐ（今日の最初のコミットより前は、昨日の最後の状態）。
//   まだ来ていない時間の行は作らない。来ていない時間に数を入れると、まだない数に見えるため
// - 言語別の数も「言語：TypeScript」のような種類で入れる（拡張子で見分ける。.ts と .tsx はまとめて TypeScript）。数えるのは分類に入るファイルだけ。
//   分類と言語は同じファイルを別の分け方で数えたもので、合計は同じになる。両方を足すと2倍になるので、合計するときは種類で絞り込む
// - SVG は絵なので、分類でも言語でも数えない

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDate } from "./buildDate.ts";

/** 分類。CSV の行もこの順 */
export const CATEGORIES = [
  { id: "engine", label: "engine" },
  { id: "grid", label: "grid" },
  { id: "app", label: "app" },
  { id: "shared", label: "shared" },
  { id: "cli", label: "cli" },
  { id: "vscode", label: "vscode" },
  { id: "macro", label: "macro" },
  { id: "unit", label: "単体テスト" },
  { id: "e2e", label: "E2E" },
  { id: "docs", label: "docs" },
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

/** リポジトリの一番上から見たパスの分類。どれにも入らなければ null（SVG は絵なので数えない） */
export function classify(path: string): Category | null {
  if (/\.svg$/i.test(path) || path.startsWith("site/samples/")) return null;
  // 過去のコミットと比較できるように、画面側の ui/ は従来の app 区分に集計する。
  path = path.replace(/^app\/web\//, "app/").replace(/^app\/src\/ui\//, "app/src/app/");
  if (path.startsWith("app/tests/unit/") || (path.startsWith("app/src/") && /\.test\.tsx?$/.test(path))) return "unit";
  if (path.startsWith("app/tests/e2e/")) return "e2e";
  for (const dir of ["engine", "grid", "app", "shared", "cli", "vscode", "macro"] as const) {
    if (path.startsWith(`app/src/${dir}/`)) return dir;
  }
  if (path.startsWith("docs/") || path.startsWith("site/") || path.startsWith("app/docs/")) return "docs";
  return null;
}

// グラフでは、詳細 CSV の対象外の Electron、性能テスト、開発文書も含める。
const groups = { app: "アプリ本体", tests: "テスト", docs: "ドキュメント", other: "その他" };
type Group = keyof typeof groups;

export function chartGroup(path: string): Group {
  // 初期の src/、旧 app/src/、現在の app/web/src/ を同じ基準で数える。
  const file = path.replace(/^app\/(?:web\/)?/, "");
  if (/\.md$/i.test(file) || /^(docs|site\/about)\/.*\.(html|css)$/.test(file)) return "docs";
  if (/^(tests\/(unit|e2e|perf|fixtures)|bench)\//.test(file) || /^(src|desktop)\/.*\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return "tests";
  if (/^src\/.*\.(?:[cm]?[jt]sx?|css)$/.test(file) || /^(index\.html|public\/(theme\.js|manifest\.webmanifest))$/.test(file)) return "app";
  if (/^desktop\/(main|display|files|help|preload|updates)\.cjs$/.test(file)) return "app";
  return "other";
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
  const html = template.replace("/*DATA*/", JSON.stringify(rows));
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
    const files: { blob: string; category: Category | null; language: Language; group: Group }[] = [];
    for (const entry of git("ls-tree", "-r", "-z", commit).split("\0")) {
      // 「<mode> <type> <sha>\t<path>」
      const tab = entry.indexOf("\t");
      if (tab < 0) continue;
      const [, type, blob] = entry.slice(0, tab).split(" ");
      const path = entry.slice(tab + 1);
      const category = classify(path);
      if (type === "blob" && blob) files.push({ blob, category, language: languageOf(path), group: chartGroup(path) });
    }
    const unread = [...new Set(files.map((f) => f.blob))].filter((b) => !lineCounts.has(b));
    for (const [blob, lines] of await readLineCounts(root, unread)) lineCounts.set(blob, lines);
    const categories = Object.fromEntries(CATEGORIES.map((c) => [c.id, { files: 0, lines: 0 }])) as Record<Category, Count>;
    const languages = Object.fromEntries(LANGUAGES.map((l) => [l.id, { files: 0, lines: 0 }])) as Record<Language, Count>;
    const totals = Object.fromEntries(Object.keys(groups).map(k => [k, { files: 0, lines: 0 }])) as Snapshot["totals"];
    for (const f of files) {
      const lines = lineCounts.get(f.blob);
      // バイナリはファイル数だけに含める。詳細 CSV の除外条件は変えない。
      totals[f.group].files++;
      totals[f.group].lines += lines ?? 0;
      if (!f.category || lines == null) continue;
      for (const count of [categories[f.category], languages[f.language]]) {
        count.files++;
        count.lines += lines;
      }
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
    console.log(`${last.time}：` + CATEGORIES.filter((c) => last.categories[c.id].files > 0).map((c) => show(c.label, last.categories[c.id])).join("、"));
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
