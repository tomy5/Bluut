import { describe, expect, it } from "vitest";
import { chartDays, classify, countLines, languageOf, lastPerDay, statePerHour, localDate, parseCommits, toCsv, CATEGORIES, LANGUAGES, type CommitCounts } from "../../../tools/metrics/stats";

// コードの量の推移（npm run stats）の数え方
describe("stats", () => {
  it("詳細 CSV の分類をグラフの5区分にまとめ、移動前のソースも同じ基準で数える", () => {
    const group = (path: string) => CATEGORIES.find(c => c.id === classify(path))?.group;
    for (const root of ["", "app/", "app/web/"]) {
      for (const dir of ["engine", "grid", "shared", "cli", "vscode", "macro"]) {
        expect(classify(root + "src/" + dir + "/file.ts")).toBe(dir);
      }
      for (const file of ["src/main.tsx", "src/pwa/sw.js", "src/app/App.tsx", "src/ui/App.tsx"]) {
        expect(group(root + file)).toBe("app");
      }
      expect(classify(root + "src/macro/x.test.ts")).toBe("unit");
      expect(classify(root + "tests/unit/architecture/fonts.test.ts")).toBe("unit");
      expect(classify(root + "tests/e2e/helpers.ts")).toBe("e2e");
      for (const file of ["bench/csv.bench.ts", "tests/perf/search.spec.ts", "tests/fixtures/sales.csv"]) {
        expect(group(root + file)).toBe("tests");
      }
      for (const dir of ["videos", "video-production", "tests/docs", "tests/screenshots", "tools/media/screenshots", "tools/media/video"]) {
        expect(group(root + dir + "/intro.spec.ts")).toBe("media");
      }
    }
    expect(group("app/desktop/src/main.cjs")).toBe("app");
    expect(group("app/desktop/src/display.test.cjs")).toBe("tests");
    expect(group("app/desktop/scripts/package-win.cjs")).toBe("tools");
    for (const root of ["desktop/", "app/desktop/"]) {
      expect(group(root + "main.cjs")).toBe("app");
      expect(group(root + "display.test.cjs")).toBe("tests");
      expect(group(root + "package-win.cjs")).toBe("tools");
    }
    for (const path of ["README.md", "app/docs/DESIGN.md", "docs/handbook/index.html", "site/handbook/index.html", "site/handbook/handbook.css", "docs/design/file-io.md"]) {
      expect(group(path), path).toBe("docs");
    }
    for (const path of ["site/about/site.css", "docs/about/index.html", "docs/marketing/intro-ja.md",
      "docs/marketing/website.md", "docs/marketing/video.md", "docs/marketing/intro-long-ja.md",
      "docs/marketing/intro-short-ja.md", "samples/csv/a.csv", "site/samples/macros/example.ts"]) {
      expect(group(path), path).toBe("media");
    }
    for (const path of ["app/web/scripts/licenses.ts", "app/web/tools/packaging/licenses.ts",
      "app/web/tools/metrics/stats.ts", "app/web/tools/samples/gen-csv.ts", ".github/workflows/ci.yml", "app/web/package.json"]) {
      expect(group(path)).toBe("tools");
    }
  });

  it("自動生成のロックファイル・画像・フォント・ライセンスを除外する", () => {
    for (const path of ["app/web/package-lock.json", "app/desktop/package-lock.json", "docs/images/icon.svg",
      "docs/images/overview.png", "site/images/overview.png", "site/images/icon.svg", "app/web/public/fonts/test.woff2", "site/videos/intro.jpg", "LICENSE", "NOTICE",
      "app/web/public/fonts/Outfit-OFL.txt", "app/web/src/ui/components/octicons-LICENSE.txt"]) {
      expect(classify(path), path).toBeNull();
    }
  });

  it("言語は拡張子で見分ける。.ts と .tsx は TypeScript、表にない拡張子は「その他」", () => {
    expect(languageOf("app/web/src/engine/handler.ts")).toBe("typescript");
    expect(languageOf("app/web/src/ui/App.tsx")).toBe("typescript");
    expect(languageOf("site/about/example.js")).toBe("other");
    expect(languageOf("app/web/src/ui/app.css")).toBe("css");
    expect(languageOf("docs/handbook/index.html")).toBe("html");
    expect(languageOf("app/docs/DESIGN.md")).toBe("markdown");
    expect(languageOf("app/web/tests/e2e/data.json")).toBe("other");
    expect(languageOf("app/web/tests/e2e/Makefile")).toBe("other");
  });

  it("行数は空行（空白だけの行も）を数えない。0 のバイトがあれば文字のファイルではない", () => {
    const enc = new TextEncoder();
    expect(countLines(enc.encode("a\n\n  \nb\r\n\tc\n"))).toBe(3);
    expect(countLines(enc.encode(""))).toBe(0);
    expect(countLines(new Uint8Array([0x89, 0x50, 0x00, 0x47]))).toBeNull();
  });

  it("git log の行を古い順に並べる。同じ秒のコミットも git の順のままにする", () => {
    const log = "2026-12-10 18:05:09 ddd\n2026-12-10 09:30:15 ccc\n2026-12-10 09:30:15 bbb\n2026-12-09 23:59:59 aaa\n";
    expect(parseCommits(log)).toEqual([
      { time: "2026-12-09 23:59:59", commit: "aaa" },
      { time: "2026-12-10 09:30:15", commit: "bbb" },
      { time: "2026-12-10 09:30:15", commit: "ccc" },
      { time: "2026-12-10 18:05:09", commit: "ddd" },
    ]);
  });

  const commits = [
    { time: "2026-12-10 23:59:59", commit: "aaa" },
    { time: "2026-12-12 00:00:00", commit: "bbb" },
    { time: "2026-12-12 13:00:00", commit: "ccc" },
    { time: "2026-12-12 13:59:59", commit: "ddd" },
    { time: "2026-12-12 13:59:59", commit: "eee" },
    { time: "2026-12-12 14:00:00", commit: "fff" },
  ];

  it("日ごとに、その日の最後のコミットを選ぶ。今日も1行で、コミットのない日は作らない", () => {
    expect(lastPerDay(commits)).toEqual([
      { time: "2026-12-10 23:59:59", commit: "aaa" },
      { time: "2026-12-12 14:00:00", commit: "fff" },
    ]);
  });

  it("日別グラフは各日の最終コミットを選び、年をまたぐ空白日も今日まで前日の状態を引き継ぐ", () => {
    const history = [
      { time: "2026-12-31 12:00:00", commit: "aaa" },
      { time: "2026-12-31 23:59:59", commit: "bbb" },
      { time: "2027-01-02 00:00:00", commit: "ccc" },
    ];
    expect(chartDays(history, "2027-01-03")).toEqual([
      { time: "2026-12-31", commit: "bbb" },
      { time: "2027-01-01", commit: "bbb" },
      { time: "2027-01-02", commit: "ccc" },
      { time: "2027-01-03", commit: "ccc" },
    ]);
  });

  it("日別グラフは履歴がなければ空、開発初日は当日の1件だけを返す", () => {
    expect(chartDays([], "2026-12-10")).toEqual([]);
    expect(chartDays(commits, "2026-12-10")).toEqual([{ time: "2026-12-10", commit: "aaa" }]);
  });

  it("今日の0時から今の時間まで、どの時間も、その時間の終わりの時点のコミットを選ぶ。コミットのない時間は前の状態を引き継ぐ", () => {
    const hours = statePerHour(commits, "2026-12-12", 15);
    expect(hours).toHaveLength(16);
    expect(hours[0]).toEqual({ time: "2026-12-12 00:00", commit: "bbb" });
    // 1時から12時はコミットがないので、0時の終わりの状態のまま
    expect(hours.slice(1, 13).every((h) => h.commit === "bbb")).toBe(true);
    expect(hours[12]).toEqual({ time: "2026-12-12 12:00", commit: "bbb" });
    // 同じ秒のコミットは、git の順で後のもの
    expect(hours[13]).toEqual({ time: "2026-12-12 13:00", commit: "eee" });
    expect(hours[14]).toEqual({ time: "2026-12-12 14:00", commit: "fff" });
    expect(hours[15]).toEqual({ time: "2026-12-12 15:00", commit: "fff" });
  });

  it("今日の最初のコミットより前の時間は、前の日の最後の状態。まだ来ていない時間と、コミットが1つもない時間は作らない", () => {
    expect(statePerHour(commits, "2026-12-11", 2)).toEqual([
      { time: "2026-12-11 00:00", commit: "aaa" },
      { time: "2026-12-11 01:00", commit: "aaa" },
      { time: "2026-12-11 02:00", commit: "aaa" },
    ]);
    expect(statePerHour(commits, "2026-12-09", 23)).toEqual([]);
  });

  it("今日の日付は、この PC の時刻で決める", () => {
    expect(localDate(new Date(2026, 0, 5, 0, 0, 0))).toBe("2026-01-05");
    expect(localDate(new Date(2026, 11, 12, 23, 59, 59))).toBe("2026-12-12");
  });

  it("CSV は BOM 付きで、1つの種類が1行。分類のあとに言語を並べ、ファイルのない種類は書かない", () => {
    const row: CommitCounts = {
      time: "2026-12-10 18:05:09",
      commit: "abc1234",
      categories: Object.fromEntries(CATEGORIES.map((c, i) => [c.id, { files: i, lines: i * 10 }])) as CommitCounts["categories"],
      languages: Object.fromEntries(LANGUAGES.map((l, i) => [l.id, { files: i, lines: i * 100 }])) as CommitCounts["languages"],
    };
    const header = "日時,コミット,種類,ファイル数,行数";
    const csv = toCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const at = "2026-12-10 18:05:09,abc1234";
    expect(csv.slice(1).split("\r\n")).toEqual([
      header,
      // 0 ファイルの engine と TypeScript は書かない
      `${at},grid,1,10`,
      `${at},app,2,20`,
      `${at},shared,3,30`,
      `${at},cli,4,40`,
      `${at},vscode,5,50`,
      `${at},macro,6,60`,
      `${at},desktop,7,70`,
      `${at},単体テスト,8,80`,
      `${at},E2E,9,90`,
      `${at},性能テスト,10,100`,
      `${at},テストデータ,11,110`,
      `${at},docs,12,120`,
      `${at},開発・配布ツール,13,130`,
      `${at},広報・サンプル,14,140`,
      `${at},言語：CSS,1,100`,
      `${at},言語：HTML,2,200`,
      `${at},言語：Markdown,3,300`,
      `${at},言語：その他,4,400`,
      "",
    ]);
    // コミットがなければ見出しだけ
    expect(toCsv([])).toBe(`\uFEFF${header}\r\n`);
  });
});
