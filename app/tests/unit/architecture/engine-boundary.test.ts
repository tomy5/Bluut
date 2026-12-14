import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript-browser";
import { describe, expect, it } from "vitest";

// .claude/CLAUDE.md の約束：src/engine は Web Worker で動くので、React や画面側のコードを import しない
const ENGINE_DIR = join(import.meta.dirname, "../../../src/engine");
// ファイルの解析・生成は src/engine/io に置き、ブラウザ固有のファイル操作は src/app/files に分ける
const FORBIDDEN = [/^react(-dom)?(\/|$)/, /^(\.\.\/)+(app|grid)(\/|$)/];

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function importSpecifiers(source: string): string[] {
  return ts.preProcessFile(source, true, true).importedFiles.map((entry) => entry.fileName);
}

describe("src/engine の依存", () => {
  it("副作用だけの読み込み、型、再エクスポート、動的読み込みを拾い、コメントや文字列は無視する", () => {
    expect(importSpecifiers(`
      import "../app/setup";
      import type { Component } from "react";
      export * from "../grid/view";
      const client = import("react-dom/client");
      // import "react-dom";
      const example = 'import React from "react"';
    `)).toEqual(["../app/setup", "react", "../grid/view", "react-dom/client"]);
  });

  it("React や画面側のモジュールを import していない", () => {
    const violations = listSourceFiles(ENGINE_DIR).flatMap((file) =>
      importSpecifiers(readFileSync(file, "utf8"))
        .filter((spec) => FORBIDDEN.some((re) => re.test(spec)))
        .map((spec) => `${relative(ENGINE_DIR, file)}: ${spec}`),
    );
    expect(violations).toEqual([]);
  });
});
