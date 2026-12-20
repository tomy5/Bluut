/// <reference path="./raw.d.ts" />
// 編集中の診断と実行前のチェックで同じ型定義を使う。DOM や Node の API は含めない。
import ts from "typescript-browser";
import es5 from "typescript-browser/lib/lib.es5.d.ts?raw";
import core from "typescript-browser/lib/lib.es2015.core.d.ts?raw";
import collection from "typescript-browser/lib/lib.es2015.collection.d.ts?raw";
import symbol from "typescript-browser/lib/lib.es2015.symbol.d.ts?raw";
import iterable from "typescript-browser/lib/lib.es2015.iterable.d.ts?raw";
import array from "typescript-browser/lib/lib.es2016.array.include.d.ts?raw";
import strings from "typescript-browser/lib/lib.es2021.string.d.ts?raw";
import { bookDts, bluutDts } from "./bluutTypes";

const library = [es5, core, collection, symbol, iterable, array, strings].join("\n");

export const macroOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, moduleDetection: ts.ModuleDetectionKind.Force, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  noLib: true, types: [], strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, erasableSyntaxOnly: true,
};

export function macroLibraries(wb?: Parameters<typeof bookDts>[0]) {
  const files = new Map<string, string>();
  files.set("lib.d.ts", library);
  files.set("bluut.d.ts", bluutDts() + '\ntype Book = import("bluut").Book;\n');
  // 保存済みのブックに書かれた旧名の型 import も、同じ API で検査する。
  files.set("legacy.d.ts", 'declare module "frogel" { export * from "bluut"; }');
  if (wb) files.set("book.d.ts", bookDts(wb));
  return files;
}
