import { describe, expect, it } from "vitest";
import { chartDays, chartGroup, classify, countLines, languageOf, lastPerDay, statePerHour, localDate, parseCommits, toCsv, CATEGORIES, LANGUAGES, type CommitCounts } from "../../../scripts/stats";

// コードの量の推移（npm run stats）の数え方
describe("stats", () => {
  it("分類：テストは置き場所によらず単体テスト。docs は docs/・site/ と旧 app/docs/。どれにも入らなければ null", () => {
    expect(classify("app/web/src/engine/handler.ts")).toBe("engine");
    expect(classify("app/web/src/engine/io/excel/xlsx.ts")).toBe("engine");
    expect(classify("app/web/src/engine/handler.test.ts")).toBe("unit");
    expect(classify("app/web/src/app/App.tsx")).toBe("app");
    expect(classify("app/web/src/ui/App.tsx")).toBe("app");
    expect(classify("app/web/src/grid/theme.ts")).toBe("grid");
    expect(classify("app/web/src/shared/i18n/ja.ts")).toBe("shared");
    expect(classify("app/web/src/cli/bluut.ts")).toBe("cli");
    expect(classify("app/web/src/vscode/extension.ts")).toBe("vscode");
    expect(classify("app/web/src/macro/x.ts")).toBe("macro");
    expect(classify("app/web/src/macro/x.test.ts")).toBe("unit");
    expect(classify("app/web/tests/unit/architecture/fonts.test.ts")).toBe("unit");
    expect(classify("app/web/tests/e2e/helpers.ts")).toBe("e2e");
    expect(classify("docs/handbook/index.html")).toBe("docs");
    expect(classify("docs/design/README.md")).toBe("docs");
    expect(classify("docs/design/files.md")).toBe("docs");
    expect(classify("site/about/index.html")).toBe("docs");
    expect(classify("site/about/site.css")).toBe("docs");
    expect(classify("app/docs/DESIGN.md")).toBe("docs");
    expect(classify("app/web/src/main.tsx")).toBeNull();
    expect(classify("app/web/src/pwa/sw.js")).toBeNull();
    expect(classify("app/web/tests/perf/scroll.spec.ts")).toBeNull();
    expect(classify("site/samples/csv/sample.csv")).toBeNull();
    expect(classify("site/samples/macros/example.ts")).toBeNull();
    expect(classify("README.md")).toBeNull();
    // SVG は絵なので数えない
    expect(classify("docs/images/icon.svg")).toBeNull();
  });

  it("移動前のコミットでもソースとテストを同じ分類で数える", () => {
    expect(classify("app/src/engine/handler.ts")).toBe("engine");
    expect(classify("app/src/engine/handler.test.ts")).toBe("unit");
    expect(classify("app/tests/unit/architecture/fonts.test.ts")).toBe("unit");
    expect(classify("app/tests/e2e/helpers.ts")).toBe("e2e");
  });

  it("日別グラフでは移動前後の実装とテストを同じ基準で分類する", () => {
    for (const root of ["", "app/", "app/web/"]) {
      expect(chartGroup(root + "src/main.tsx")).toBe("app");
      expect(chartGroup(root + "src/engine/handler.test.ts")).toBe("tests");
      expect(chartGroup(root + "tests/e2e/helpers.ts")).toBe("tests");
      expect(chartGroup(root + "bench/csv.bench.ts")).toBe("tests");
    }
    for (const root of ["desktop/", "app/desktop/"]) {
      expect(chartGroup(root + "main.cjs")).toBe("app");
      expect(chartGroup(root + "display.test.cjs")).toBe("tests");
      expect(chartGroup(root + "package-win.cjs")).toBe("other");
    }
  });

  it("日別グラフでは性能計測とテストデータをテストに含め、撮影用スクリプトや配布用サンプルを分ける", () => {
    expect(chartGroup("app/web/tests/perf/search.spec.ts")).toBe("tests");
    expect(chartGroup("app/web/tests/fixtures/sales-small.csv")).toBe("tests");
    expect(chartGroup("app/web/tests/docs/screenshots.spec.ts")).toBe("other");
    expect(chartGroup("app/web/tests/screenshots/screenshots.spec.ts")).toBe("other");
    expect(chartGroup("app/web/videos/intro.spec.ts")).toBe("other");
    expect(chartGroup("app/web/video-production/intro.spec.ts")).toBe("other");
    expect(chartGroup("site/samples/macros/example.ts")).toBe("other");
  });

  it("日別グラフでは README・設計書・ハンドブック・紹介ページを文書として数え、画像や設定を分ける", () => {
    for (const path of ["README.md", "app/docs/DESIGN.md", "docs/handbook/index.html", "site/about/site.css"]) {
      expect(chartGroup(path)).toBe("docs");
    }
    expect(chartGroup("docs/images/overview.png")).toBe("other");
    expect(chartGroup("app/web/package-lock.json")).toBe("other");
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
      `${at},単体テスト,7,70`,
      `${at},E2E,8,80`,
      `${at},docs,9,90`,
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
