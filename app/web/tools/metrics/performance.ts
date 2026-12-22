// 計測を終えてから追記する。環境や行数が異なる測定値は線で結ばない。
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";
import { join } from "node:path";

export type Measurement = { name: string; value: number; unit: "ms" | "fps" | "MiB" };
type Sample = {
  time: string;
  commit: string;
  environment: string;
  rows: number;
  measurements: Measurement[];
};

export function recordPerformance(rows: number, runtime: string, measurements: Measurement[]) {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const cpu = cpus();
  const sample: Sample = {
    time: new Date().toISOString(),
    commit: git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "--", "..") ? " +作業中" : ""),
    environment: [runtime, process.platform, release(), process.arch, cpu[0]?.model, cpu.length + " CPU", Math.round(totalmem() / 2 ** 30) + " GiB"].join(" · "),
    rows, measurements,
  };
  saveSample(join(import.meta.dirname, "../../../../out"), sample);
}

export function saveSample(dir: string, sample: Sample) {
  if (!sample.measurements.length || sample.measurements.some(m => !Number.isFinite(m.value) || m.value < 0)) {
    throw new Error("計測値が不正です");
  }
  mkdirSync(dir, { recursive: true });
  const log = join(dir, "performance.jsonl");
  appendFileSync(log, JSON.stringify(sample) + "\n");
  const history: Sample[] = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  writeFileSync(join(dir, "performance.html"), report(history));
}

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const format = (n: number) => n.toLocaleString("ja-JP", { maximumFractionDigits: 2 });

function report(history: Sample[]): string {
  type Series = Map<string, { label: string; value: number }[]>;
  const groups = new Map<string, Series>();
  for (const sample of history) {
    const key = sample.environment + " · " + format(sample.rows) + " 行";
    const series: Series = groups.get(key) ?? new Map();
    groups.set(key, series);
    const label = new Date(sample.time).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) + " · " + sample.commit;
    for (const { name, unit, value } of sample.measurements) {
      const title = name + "（" + unit + "）";
      const data = series.get(title) ?? [];
      data.push({ label, value });
      series.set(title, data);
    }
  }
  const sections = [];
  for (const [key, series] of groups) {
    const charts = [];
    for (const [title, data] of series) {
      const recent = data.slice(-30);
      const last = recent.at(-1)!;
      const max = Math.max(...recent.map(p => p.value));
      const xy = recent.map(({ value }, i) => [recent.length === 1 ? 150 : 5 + 290 * i / (recent.length - 1), 77 - 72 * value / (max || 1)]);
      const dots = recent.map((p, i) => `<circle cx="${xy[i]![0]}" cy="${xy[i]![1]}" r="3"><title>${escape(p.label)} · ${format(p.value)}</title></circle>`).join("");
      charts.push(`<article><header><b>${escape(title)}</b><strong>${format(last.value)}</strong></header>
        <svg viewBox="0 0 300 82" role="img" aria-label="最大 ${format(max)}、最小目盛 0">
          <path d="M5 77H295" stroke="#ccd7eb"/>
          <polyline points="${xy.join(" ")}" fill="none" stroke="currentColor" stroke-width="2"/>${dots}
        </svg><small>${escape(last.label)}</small></article>`);
    }
    sections.push(`<h2>${escape(key)}</h2><section>${charts.join("")}</section>`);
  }
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bluut｜性能の推移</title>
<style>
body{margin:3%;background:#eef2fa;color:#142642;font:15px system-ui,sans-serif;font-variant-numeric:tabular-nums}
h2{font-size:16px;margin-top:2em}small,p{color:#546580}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:16px}
article{padding:18px;background:white;border-radius:12px}header{display:flex;align-items:center;justify-content:space-between;gap:8px}strong{font-size:20px}
svg{display:block;color:#075ce0;fill:currentColor;width:100%;height:120px;margin:10px 0}
</style><h1>Bluut の性能推移</h1>
<p>最大30回分を計測順に表示。縦軸は項目ごとに 0 から最大値まで。右上は最新値。点にカーソルを合わせると日時（日本時間）とコミットを確認できます。</p>
<p>fps は高いほど、処理時間は短いほど良好です。RSS は Node.js プロセス全体のメモリ使用量です。最大値はプロセスの開始から計測時点までを含みます。</p>
${sections.join("")}</html>`;
}
