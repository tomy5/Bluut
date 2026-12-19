// TypeScript は型検査と変換だけに使う。利用者のコードが動くのは、実行ごとに破棄する QuickJS の中だけ。
import type { MacroPause } from "../shared/protocol";
import type { Workbook } from "../engine/workbook";
import { runtimeMessages } from "../shared/i18n/macroRuntime";
import { COLUMN_TYPES } from "../shared/schema";
import { macroBook, type MacroBook, type MacroTable } from "./api";
import { MacroError } from "./valueConversion";

export async function validateMacro(source: string, wb?: Workbook): Promise<void> {
  const { compileMacro } = await import("./checkMacro");
  compileMacro(source, wb);
}

// QuickJS の中で組み立てる API。ホストの関数やオブジェクトを渡さず、呼び出す操作とデータだけを JSON でやり取りする。
// 変換で NaN や undefined が null に化けると、入力済みの値を消してしまうので拒否する。
const guest = `
((send) => {
  delete globalThis.send;
  const { parse, stringify } = JSON;
  const finite = Number.isFinite;
  function call(...args) {
    const request = stringify(args, (_, v) => {
      if (typeof v === "undefined" || typeof v === "function" || typeof v === "symbol" || (typeof v === "number" && !finite(v))) throw new TypeError();
      return v;
    });
    return parse(send(request));
  }
  function table(name) {
    call("table", name);
    return {
      name,
      get rowCount() { return call("rowCount", name); },
      get columnNames() { return call("columnNames", name); },
      column(key) {
        return {
          ...call("column", name, key),
          values: () => call("values", name, key),
          setValues: values => call("setValues", name, key, values)
        };
      },
      rowsWhere(test) {
        const n = this.rowCount, rows = [];
        for (let i = 0; i < n; i++) if (test(i) === true) rows.push(i);
        return rows;
      },
      addRows: n => call("addRows", name, n),
      deleteRows: rows => call("deleteRows", name, rows),
      sort: keys => call("sort", name, keys),
      replaceRows: (source, rows, columns) => call("replaceRows", name, source.name, rows, columns)
    };
  }
  const log = (...args) => call("log", args.map(String).join(" "));
  globalThis.console = { log, error: log };
  return {
    get tableNames() { return call("tableNames"); },
    table,
    addTable: (name, columns) => table(call("addTable", name, columns))
  };
})(globalThis.send)`;

type Columns = Parameters<MacroBook["addTable"]>[1];
type Keys = Parameters<MacroTable["sort"]>[0];
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
const rows = (v: unknown): v is number[] => Array.isArray(v) && v.every(Number.isSafeInteger);
const keys = (v: unknown): v is Keys => Array.isArray(v) && v.every((k) => typeof k?.column === "string" && (k.direction === undefined || k.direction === "asc" || k.direction === "desc"));
const columns = (v: unknown): v is Columns => Array.isArray(v) && v.every((c) => typeof c?.name === "string" &&
  COLUMN_TYPES.includes(c.type) && (c.currency === undefined || ["JPY", "USD", "EUR"].includes(c.currency)) &&
  (c.choices === undefined || strings(c.choices)));

/** ホストでの処理は QuickJS のメモリ・時間制限の外なので、呼び出し回数と処理するセル数も制限する。 */
function bridge(book: MacroBook) {
  const m = runtimeMessages();
  let calls = 4096;
  let cells = 2_000_000;
  let log = "";
  const charge = (n: number) => {
    if (!Number.isSafeInteger(n) || n < 0 || (cells -= n) < 0) throw new MacroError(m.limit);
  };
  const dispatch = (request: unknown): unknown => {
    if (!Array.isArray(request)) throw new MacroError(m.invalid);
    const [op, name, a, b, c]: unknown[] = request;
    if (op === "tableNames") return book.tableNames;
    if (typeof name !== "string") throw new MacroError(m.invalid);
    if (op === "log") {
      if (log.length + name.length > 16_384) throw new MacroError(m.limit);
      log += name + "\n";
      return;
    }
    if (op === "addTable" && columns(a)) {
      if (a.length > 256) throw new MacroError(m.limit);
      return book.addTable(name, a).name;
    }
    const table = book.table(name);
    if (op === "table") return;
    if (op === "rowCount") return table.rowCount;
    if (op === "columnNames") return table.columnNames;
    if (op === "addRows" && typeof a === "number") {
      charge(a * Math.max(1, table.columnNames.length));
      return table.addRows(a);
    }
    if (op === "deleteRows" && rows(a)) {
      charge(table.rowCount * Math.max(1, table.columnNames.length) + a.length);
      return table.deleteRows(a);
    }
    if (op === "sort" && keys(a)) {
      charge(table.rowCount * a.length);
      return table.sort(a);
    }
    if (op === "replaceRows" && typeof a === "string" && rows(b) && strings(c)) {
      charge((table.rowCount + b.length) * Math.max(1, table.columnNames.length, c.length));
      return table.replaceRows(book.table(a), b, c);
    }
    if (typeof a === "string") {
      const col = table.column(a);
      if (op === "column") return { name: col.name, type: col.type, computed: col.computed };
      charge(table.rowCount);
      if (op === "values") return col.values();
      if (op === "setValues" && Array.isArray(b) && b.every((v) => v === null || typeof v === "boolean" || typeof v === "string" || Number.isFinite(v))) return col.setValues(b);
    }
    throw new MacroError(m.invalid);
  };
  return {
    output: () => log.trimEnd(),
    send(request: string) {
      if (--calls < 0 || request.length > 8_000_000) throw new MacroError(m.limit);
      const response = JSON.stringify(dispatch(JSON.parse(request)) ?? null);
      if (response.length > 8_000_000) throw new MacroError(m.limit);
      return response;
    },
  };
}

/** 呼び出し側が用意した作業用ブックを操作する。成功時だけブックを採用すること。 */
export async function runMacro(
  wb: Workbook, source: string, onChange?: () => void,
  debug?: { lines: number[]; pause: (state: MacroPause) => Promise<boolean> },
  onFailureLog?: (log: string) => void,
): Promise<string> {
  const { compileMacro } = await import("./checkMacro");
  const code = compileMacro(source, wb, debug?.lines);
  const { newQuickJSWASMModuleFromVariant } = await import("quickjs-emscripten-core");
  const wasm = await newQuickJSWASMModuleFromVariant(import("@jitl/quickjs-wasmfile-release-sync"));
  const m = runtimeMessages();
  const api = bridge(macroBook(wb, undefined, onChange));
  const vm = wasm.newContext();
  let deadline = performance.now() + 3000;
  let failure: MacroError | undefined;
  const stop = () => {
    if (performance.now() >= deadline) failure ??= new MacroError(m.limit);
    return failure !== undefined;
  };
  try {
    vm.runtime.setMemoryLimit(64 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    vm.runtime.setInterruptHandler(stop);
    vm.newFunction("send", (arg) => {
      try {
        if (stop() || !arg || vm.typeof(arg) !== "string") throw new MacroError(m.invalid);
        return vm.newString(api.send(vm.getString(arg)));
      } catch (e) {
        // 利用者が例外を捕捉しても、反映途中のブックは採用させない。
        failure ??= e instanceof MacroError ? e : new MacroError(m.invalid);
        return vm.undefined;
      }
    }).consume((send) => vm.setProp(vm.global, "send", send));
    // 値は VM 内で表示用の短い文字列にする。オブジェクトのプロパティや getter は読まない。
    let program = `"use strict";
      const book = ${guest};
      const exports = {};
      const step = (() => {
        const stringify = JSON.stringify, str = String;
        (function(exports) {\n${code}\n})(exports);
        const run = exports.default(book);
        if (!${!!debug?.lines.length}) {
          if (run !== undefined) throw new Error(${JSON.stringify(m.invalid)});
          return () => "";
        }
        return () => {
          const next = run.next();
          if (next.done) {
            if (next.value !== undefined) throw new Error(${JSON.stringify(m.invalid)});
            return "";
          }
          const [line, locals] = next.value;
          return stringify({line, variables: locals.map(([name, v]) => ({
            name, value: v !== null && typeof v === "object" ? "[Object]" :
              typeof v === "function" ? "[Function]" : str(v).slice(0, 512)
          }))});
        };
      })();
      step();`;
    for (;;) {
      const result = vm.evalCode(program, "macro.js", { type: "global" });
      if (result.error) {
        const detail = result.error.consume((error) => {
          // QuickJS のオブジェクトは VM の外で展開しない。
          vm.setProp(vm.global, "__macroError", error);
          const info = vm.evalCode("String(globalThis.__macroError).slice(0, 1000)");
          if (info.error) { info.error.dispose(); return ""; }
          return info.value.consume((v) => vm.typeof(v) === "string" ? vm.getString(v) : "");
        });
        throw failure ?? new MacroError(detail ? m.failed + "\n" + detail : m.failed);
      }
      const json = result.value.consume((v) => vm.getString(v));
      if (stop()) throw failure;
      if (!json || !debug) break;
      const state: MacroPause = JSON.parse(json);
      if (!debug.lines.includes(state.line) || !Array.isArray(state.variables) ||
          state.variables.length > 100 || !state.variables.every((v) =>
            typeof v?.name === "string" && typeof v.value === "string")) throw new MacroError(m.invalid);
      const start = performance.now();
      if (!await debug.pause({ line: state.line, variables: state.variables, log: api.output() })) throw new MacroError(m.cancelled);
      deadline += performance.now() - start;
      program = "step()";
    }
    return api.output();
  } catch (error) {
    onFailureLog?.(api.output());
    throw error;
  } finally {
    vm.dispose();
  }
}
