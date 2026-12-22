import { isBuiltin } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import ts from "typescript-browser";
import { expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../../src");

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.(tsx?|js)$/.test(name) ? [path] : [];
  });
}

type Edge = { spec: string; kind: "static" | "type" | "dynamic" | "worker" };

// 型や遅延読み込みも層の境界を越える。初期化時の循環は静的な値の参照だけで調べる。
function imports(file: string, source: string): Edge[] {
  const edges: Edge[] = [];
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      const named = ts.isImportDeclaration(node)
        ? !node.importClause?.name && node.importClause?.namedBindings
        : node.exportClause;
      const typeOnly = clause?.isTypeOnly || (named && (ts.isNamedImports(named) || ts.isNamedExports(named))
        && named.elements.length && named.elements.every(e => e.isTypeOnly));
      const spec = node.moduleSpecifier;
      if (spec && ts.isStringLiteral(spec)) edges.push({ spec: spec.text, kind: typeOnly ? "type" : "static" });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      edges.push({ spec: node.argument.literal.text, kind: "type" });
    } else if (ts.isCallExpression(node)) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) edges.push({ spec: arg.text, kind: "dynamic" });
        if (ts.isIdentifier(node.expression) && node.expression.text === "require") edges.push({ spec: arg.text, kind: "static" });
      }
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Worker") {
      const url = node.arguments?.[0];
      const path = url && ts.isNewExpression(url) ? url.arguments?.[0] : url;
      if (path && ts.isStringLiteralLike(path)) edges.push({ spec: path.text, kind: "worker" });
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
  return edges;
}

it("副作用・型・再エクスポート・遅延読み込み・Worker を区別し、コメントや文字列は無視する", () => {
  expect(imports("index.ts", `
    import "../ui/setup";
    import type { Component } from "react";
    export * from "../grid/view";
    const client = import("react-dom/client");
    new Worker(new URL("../engine/worker.ts", import.meta.url));
    // import "react-dom";
    const example = 'import React from "react"';
  `)).toEqual([
    { spec: "../ui/setup", kind: "static" },
    { spec: "react", kind: "type" },
    { spec: "../grid/view", kind: "static" },
    { spec: "react-dom/client", kind: "dynamic" },
    { spec: "../engine/worker.ts", kind: "worker" },
  ]);
});

const allowed: Record<string, string[]> = {
  "main.tsx": ["ui", "shared"],
  shared: [], grid: ["shared"], ui: ["shared", "grid"],
  engine: ["shared"], macro: ["shared", "engine"],
  cli: ["shared", "engine", "macro"], vscode: ["shared"], pwa: [],
};

function permits(file: string, { spec, kind }: Edge): boolean {
  const from = file.split("/")[0]!;
  if (!spec.startsWith(".")) {
    if (kind === "worker") return false;
    if (isBuiltin(spec)) return from === "cli" || from === "vscode";
    if (spec === "vscode") return from === "vscode";
    if (/^react(-dom)?(\/|$)/.test(spec)) return from === "ui" || from === "main.tsx";
    return true;
  }
  const target = join(dirname(file), spec).split(sep).join("/").replace(/\.[jt]sx?$/, "");
  const to = target.split("/")[0]!;
  if (kind === "worker") {
    // UI は Worker の入口だけを起動できる。処理本体は import しない。
    return from === "ui" ? ["engine/worker", "engine/formula/trialWorker", "macro/hintsWorker"].includes(target)
      : from === "engine" && to === "engine";
  }
  if (file.startsWith("engine/types/")) {
    return target.startsWith("engine/types/") || to === "shared"
      || (file === "engine/types/convert.ts" && target.startsWith("engine/store/"));
  }
  if (file === "engine/io/tableImport.ts") {
    return target.startsWith("engine/types/") || target.startsWith("engine/store/")
      || (to === "shared" && target !== "shared/csvTokenizer");
  }
  if (file.startsWith("engine/io/excel/") && target.startsWith("engine/io/csv/")) return false;
  if (file === "engine/jobControl.ts") return to === "shared";
  if (from === "engine" && to === "macro") return file === "engine/handler.ts" && kind === "dynamic" && target === "macro/runtime";
  if (from === "vscode" && to === "engine") return file === "vscode/vsix.ts" && target === "engine/io/zip";
  if (from === "vscode" && (target === "cli/backup" || target === "macro/bluutTypes")) return true;
  return from === to || !!allowed[from]?.includes(to);
}

it("型の層から入出力へ戻る参照や、実行環境をまたぐ直接参照を拒む", () => {
  expect(permits("engine/types/values.ts", { spec: "../types/../io/tableImport", kind: "type" })).toBe(false);
  expect(permits("shared/schema.ts", { spec: "node:path", kind: "static" })).toBe(false);
  expect(permits("ui/App.tsx", { spec: "../engine/worker.ts", kind: "worker" })).toBe(true);
  expect(permits("ui/App.tsx", { spec: "../engine/worker.ts", kind: "dynamic" })).toBe(false);
  expect(permits("ui/App.tsx", { spec: "../engine/handler.ts", kind: "worker" })).toBe(false);
});

const sources = new Map(listSourceFiles(SRC)
  .map(file => [relative(SRC, file), imports(file, readFileSync(file, "utf8"))]));

const product = new Map([...sources].filter(([file]) => !/\.(test|d)\.tsx?$/.test(file)));

it("エンジンはテストを含めて React や画面に依存しない", () => {
  const violations: string[] = [];
  for (const [file, edges] of sources) {
    if (!file.startsWith("engine" + sep)) continue;
    for (const { spec } of edges) {
      const target = join(dirname(file), spec).split(sep)[0];
      if (/^react(-dom)?(\/|$)/.test(spec) || target === "ui" || target === "grid") violations.push(file + ": " + spec);
    }
  }
  expect(violations).toEqual([]);
});

// テストは複数の層を組み合わせるため、本体だけを調べる。
it("画面・計算・CLI・拡張の参照先を各実行環境の境界に保つ", () => {
  const violations: string[] = [];
  for (const [path, edges] of product) {
    const file = path.split(sep).join("/");
    for (const edge of edges) {
      if (!permits(file, edge)) violations.push(file + " (" + edge.kind + "): " + edge.spec);
    }
  }
  expect(violations).toEqual([]);
});

function importCycles(sources: Map<string, Edge[]>): string[] {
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
    for (const { spec, kind } of sources.get(file)!) {
      if (kind !== "static" || !spec.startsWith(".")) continue;
      const base = join(dirname(file), spec).replace(/\.jsx?$/, "");
      const target = [join(dirname(file), spec), base, base + ".ts", base + ".tsx", join(base, "index.ts"), join(base, "index.tsx")]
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
  const graph = () => new Map([...sources].map(([file, text]) => [file, imports(file, text)]));
  expect(importCycles(graph())).toEqual([]);
  sources.set("b.ts", 'export * from "./a";');
  expect(importCycles(graph())).toEqual([`a.ts → ${index} → b.ts → a.ts`]);
});

it("本体の TypeScript に静的な循環依存がない", () => {
  expect(importCycles(product)).toEqual([]);
});
