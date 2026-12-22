import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { saveSample } from "../../../tools/metrics/performance";

it("性能履歴は追記し、実行環境・行数・単位が異なる値を同じ線で結ばない", ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), "bluut-performance-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const record = (environment: string, rows: number, value: number, unit: "ms" | "MiB" = "ms") =>
    saveSample(dir, {
      environment, rows, commit: "1234567", time: "2026-12-01T15:01:00Z",
      measurements: [{ name: "open", value, unit }],
    });
  record("Node", 100_000, 0);
  record("Node", 100_000, 14);
  record("Node", 100_000, 8, "MiB");
  record("Node", 1_000_000, 35);
  record("<script>", 1_000_000, 37);
  expect(() => record("Node", 100_000, NaN)).toThrow();
  const raw = readFileSync(join(dir, "performance.jsonl"), "utf8").trim().split("\n");
  expect(raw.map(line => JSON.parse(line).measurements[0].value)).toEqual([0, 14, 8, 35, 37]);
  const html = readFileSync(join(dir, "performance.html"), "utf8");
  expect(html.match(/<article>/g)).toHaveLength(4);
  expect(html.match(/<circle /g)).toHaveLength(5);
  expect(html).toContain("open（MiB）");
  expect(html).toContain("2026/12/2");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toMatch(/NaN|Infinity|<script>/);
});
