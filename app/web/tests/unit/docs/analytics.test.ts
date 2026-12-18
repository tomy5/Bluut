import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("外部スクリプト", () => {
  it.each([
    "../../../index.html",
    "../../../../../site/about/index.html",
    "../../../../../site/about/en/index.html",
    "../../../../../docs/handbook/index.html",
    "../../../../../docs/handbook/formulas.html",
    "../../../../../docs/handbook/philosophy.html",
    "../../../../../docs/handbook/enterprise.html",
  ])("%s は外部からスクリプトを読み込まない", (path) => {
    const html = readFileSync(new URL(path, import.meta.url), "utf8");
    expect(html).not.toMatch(/<script\b[^>]*\ssrc\s*=\s*["']?\s*(?:https?:)?\/\//i);
  });
});
