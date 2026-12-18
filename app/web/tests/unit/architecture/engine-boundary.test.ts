import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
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

// テストでは複数の層を組み合わせて検証するため、本体だけを調べる。
it("画面側の依存方向を app → grid → shared に保つ", () => {
  const src = dirname(ENGINE_DIR);
  const allowed = new Set<string>();
  const violations: string[] = [];
  for (const layer of ["shared", "grid", "app"]) {
    allowed.add(layer);
    for (const file of listSourceFiles(join(src, layer))) {
      if (/\.test\.tsx?$/.test(file)) continue;
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        if (!spec.startsWith(".")) continue;
        const target = relative(src, join(dirname(file), spec)).split(sep)[0]!;
        if (!allowed.has(target)) violations.push(`${relative(src, file)}: ${spec}`);
      }
    }
  }
  expect(violations).toEqual([]);
});

// 起動時のモジュール初期化順に関わる相対参照だけを追う。型と import() は対象外。
function staticImports(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const paths: string[] = [];
  for (const node of tree.statements) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      if (clause?.isTypeOnly || (!clause?.name && named && ts.isNamedImports(named) &&
          named.elements.length && named.elements.every(e => e.isTypeOnly))) continue;
    } else if (ts.isExportDeclaration(node)) {
      const named = node.exportClause;
      if (node.isTypeOnly || (named && ts.isNamedExports(named) &&
          named.elements.length && named.elements.every(e => e.isTypeOnly))) continue;
    } else continue;
    const spec = node.moduleSpecifier;
    if (spec && ts.isStringLiteral(spec) && spec.text.startsWith(".")) paths.push(spec.text);
  }
  return paths;
}

function importCycles(sources: Map<string, string>): string[] {
  const visited = new Set<string>();
  const stack: string[] = [];
  const cycles: string[] = [];
  function visit(file: string) {
    const start = stack.indexOf(file);
    if (start !== -1) {
      cycles.push([...stack.slice(start), file].join(" → "));
      return;
    }
    if (visited.has(file)) return;
    visited.add(file);
    stack.push(file);
    for (const spec of staticImports(file, sources.get(file)!)) {
      const base = join(dirname(file), spec).replace(/\.jsx?$/, "");
      const target = [base, base + ".ts", base + ".tsx", join(base, "index.ts"), join(base, "index.tsx")]
        .find(path => sources.has(path));
      if (target) visit(target);
    }
    stack.pop();
  }
  for (const file of sources.keys()) visit(file);
  return cycles;
}

it("副作用 import と再エクスポートの循環を検出し、型だけの参照や動的 import は除く", () => {
  const index = join("ui", "index.tsx");
  const sources = new Map([
    ["a.ts", 'import "./ui";'],
    [index, 'export { type A, value } from "../b.js";'],
    ["b.ts", 'import type { A } from "./a"; export { type B } from "./a"; const later = import("./a");'],
  ]);
  expect(importCycles(sources)).toEqual([]);
  sources.set("b.ts", 'export * from "./a";');
  expect(importCycles(sources)).toEqual([`a.ts → ${index} → b.ts → a.ts`]);
});

it("本体の TypeScript に静的な循環依存がない", () => {
  const src = dirname(ENGINE_DIR);
  const files = listSourceFiles(src).filter(file => !/\.(test|d)\.tsx?$/.test(file));
  const sources = new Map(files.map(file => [relative(src, file), readFileSync(file, "utf8")]));
  expect(importCycles(sources)).toEqual([]);
});
