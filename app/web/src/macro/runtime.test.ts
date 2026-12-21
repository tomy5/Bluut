import { describe, expect, it } from "vitest";
import { defaultContext } from "../engine/types/values";
import { Workbook } from "../engine/workbook";
import { macroBook } from "./api";
import { runMacro, validateMacro } from "./runtime";

function sample() {
  const wb = new Workbook(defaultContext);
  const table = macroBook(wb).addTable("sales", [{ name: "amount", type: "number" }]);
  table.addRows(3);
  table.column("amount").setValues([12, null, 34]);
  return { wb, table };
}

const macro = (body: string) => `export default function (book: Book): void { ${body} }`;

describe("ブック内のマクロ", () => {
  it("import や export なしで main に現在のブックを渡す", async () => {
    const { wb } = sample();
    const source = `function main(book: Book): void {
      console.log(book.table("sales").rowCount);
    }`;
    await validateMacro(source, wb);
    expect(await runMacro(wb, source)).toBe("3");
  });

  it("別のマクロの停止点を無視し、選んだ関数だけで停止する", async () => {
    const { wb } = sample();
    const source = `function main() {
  console.log("main");
}
function report(book: Book) {
  console.log(book.table("sales").rowCount);
}`;
    const stopped: number[] = [];
    const log = await runMacro(wb, source, undefined, {
      lines: [2, 5], pause: async state => { stopped.push(state.line); return true; },
    }, undefined, "report");
    expect(stopped).toEqual([5]);
    expect(log).toBe("3");
  });

  it("実行できない名前を指定しても既定の関数には切り替えない", async () => {
    const { wb, table } = sample();
    const source = `function main(book: Book) { book.table("sales").addRows(1); }
      function helper(n: number) { console.log(n); }
      function result() { return 1; }
      async function later() {}`;
    for (const entry of ["missing", "helper", "result", "later", "main();"]) {
      await expect(runMacro(wb, source, undefined, undefined, undefined, entry)).rejects.toThrow();
    }
    expect(table.rowCount).toBe(3);
  });

  it("main の宣言と同じ行の型エラーも入力した行・列で示す", async () => {
    const { wb } = sample();
    const source = '// 注文数\nfunction main(book: Book): void { const n: number = "x"; }';
    await expect(validateMacro(source, wb)).rejects.toThrow(/\n2:41 TS2322\b/);
  });

  it.each(["bluut", "frogel"])("%s の既存の API で列をまとめて読み書きし、空欄を保ち、ログを返す", async (moduleName) => {
    const { wb, table } = sample();
    const source = `import type { Book } from "${moduleName}";
      export default function (book: Book): void {
        const sales = book.table("sales");
        const amounts = sales.column("amount");
        amounts.setValues(amounts.values().map(n => n === null ? null : n * 2));
        console.log(sales.name, sales.rowCount);
      }`;
    await validateMacro(source, wb);
    expect(table.column("amount").values()).toEqual([12, null, 34]);
    expect(await runMacro(wb, source)).toBe("sales 3");
    expect(table.column("amount").values()).toEqual([24, null, 68]);
  });

  it("通常の import、非同期関数、構文の誤り、列に合わない値を拒否する", async () => {
    const { wb } = sample();
    await expect(validateMacro('import fs from "fs";' + macro(""))).rejects.toThrow(/bluut/);
    await expect(validateMacro("export default async function () {}")).rejects.toThrow(/main/);
    await expect(validateMacro("export default function (book: string) {}", wb)).rejects.toThrow(/main/);
    await expect(validateMacro(macro("const n = ;"))).rejects.toThrow(/TS/);
    await expect(runMacro(wb, macro('book.table("sales").column("amount").setValues(["1", "2", "3"]);'))).rejects.toThrow(/TS/);
  });

  it("ブラウザと Node.js の機能は見えない。実行ごとに新しい環境を使う", async () => {
    const { wb } = sample();
    expect(await runMacro(wb, macro(`
      const g = globalThis as any;
      console.log(typeof g.fetch, typeof g.process, typeof g.document, typeof g.postMessage);
      g.secret = "test";
    `))).toBe("undefined undefined undefined undefined");
    expect(await runMacro(wb, macro("console.log(typeof (globalThis as any).secret)"))).toBe("undefined");
  });

  it("行数を先に制限し、マクロ内でエラーを捕捉しても成功扱いにしない", async () => {
    const { wb, table } = sample();
    await expect(runMacro(wb, macro('try { book.table("sales").addRows(1_000_000_000); } catch {}'))).rejects.toThrow(/上限/);
    expect(table.rowCount).toBe(3);
  });
});

it("ループ内で同じ行に繰り返し停止し、再実行せず続きから進む", async () => {
  const { wb } = sample();
  const seen: string[] = [];
  const log = await runMacro(wb, `function main(book: Book): void {
    for (const n of [10, 20]) {
      console.log(n);
    }
  }`, undefined, {
    lines: [3],
    pause: async ({ line, variables, log }) => {
      seen.push([line, variables.find((v) => v.name === "n")?.value, log].join("/"));
      return true;
    },
  });
  expect(seen).toEqual(["3/10/", "3/20/10"]);
  expect(log).toBe("10\n20");
});

it("停止できない行が指定された場合は書き込む前に知らせる", async () => {
  const { wb, table } = sample();
  await expect(runMacro(wb, 'function main(book: Book) {\n book.table("sales").addRows(1);\n}', undefined,
    { lines: [3], pause: async () => true })).rejects.toThrow(/停止/);
  expect(table.rowCount).toBe(3);
});

it("ステップオーバーでも補助関数のブレークポイントで止まり、続行で同じ処理を繰り返さない", async () => {
  const { wb, table } = sample();
  const stops: number[] = [];
  const output = await runMacro(wb, `function main(book: Book): void {
    append(book);
    console.log(book.table("sales").rowCount);
  }
  function append(book: Book): void {
    book.table("sales").addRows(1);
    console.log("added");
  }`, undefined, {
    step: true,
    lines: [7],
    pause: async ({ line }) => {
      stops.push(line);
      return stops.length === 1 ? "over" as const : true;
    },
  });
  expect(stops).toEqual([2, 7]);
  expect(output).toBe("added\n4");
  expect(table.rowCount).toBe(4);
});

it("入れ子の引数を内側から一度ずつ評価し、補助関数から呼出元へ戻る", async () => {
  const { wb } = sample();
  const stops: number[] = [];
  const output = await runMacro(wb, `function twice(n: number): number {
    console.log(n);
    return n * 2;
  }
  function main(book: Book): void {
    const result = twice(twice(3));
    console.log(result);
  }`, undefined, {
    step: true,
    lines: [],
    pause: async ({ line }) => {
      stops.push(line);
      return "into" as const;
    },
  });
  expect(stops).toEqual([6, 2, 3, 2, 3, 7]);
  expect(output).toBe("3\n6\n12");
});

it("変数ウォッチは配列とオブジェクトの中身を示し、getter は実行しない", async () => {
  const { wb } = sample();
  let variables: Record<string, string> = {};
  const output = await runMacro(wb, `function main(book: Book): void {
    let reads = 0;
    const data = {value: 123, get dangerous() { reads++; throw new Error("getter"); }};
    const list = [1, 2, 3];
    console.log(reads);
  }`, undefined, {
    lines: [5],
    pause: async (state) => {
      expect(state.variables.find(v => v.name === "data")?.children?.[1]).toMatchObject({ kind: "opaque", value: "[Getter]" });
      variables = Object.fromEntries(state.variables.map(v => [v.name, v.value]));
      return true;
    },
  });
  expect(output).toBe("0");
  expect(variables.data).toContain("value: 123");
  expect(variables.data).toContain("[Getter]");
  expect(variables.list).toBe("[1, 2, 3]");
});

it("ステップアウトは呼び出した行をたどり、直近の呼び出し元の次の文で止まる", async () => {
  const { wb } = sample();
  const stacks: string[][] = [];
  const output = await runMacro(wb, `function main(book: Book) {
    const answer =
      outer(5);
    console.log(answer);
    console.log("done");
  }
  function outer(n: number) {
    const result = inner(n);
    return result + 1;
  }
  function inner(n: number) {
    console.log(n);
    return n * 2;
  }`, undefined, {
    lines: [12],
    pause: async ({ stack }) => {
      stacks.push(stack!.map(f => f.name + ":" + f.line));
      return "out" as const;
    },
  });
  expect(stacks).toEqual([
    ["inner:12", "outer:8", "main:3"],
    ["outer:9", "main:3"],
    ["main:4"],
  ]);
  expect(output).toBe("5\n11\ndone");
});

it("ステップアウトでも指定行で停止し、例外を捕捉した時点で呼び出し履歴を戻す", async () => {
  const { wb } = sample();
  const stacks: string[][] = [];
  const output = await runMacro(wb, `function main(book: Book) {
    try {
      fail();
    } catch {
      console.log("caught");
    }
  }
  function fail(): void {
    console.log("start");
    throw new Error("oops");
  }`, undefined, {
    lines: [9, 10],
    pause: async ({ stack }) => {
      stacks.push(stack!.map(f => f.name + ":" + f.line));
      return "out" as const;
    },
  });
  expect(stacks).toEqual([["fail:9", "main:3"], ["fail:10", "main:3"], ["main:5"]]);
  expect(output).toBe("start\ncaught");
});

it("ウォッチは配列の全長を保ち、展開する項目と文字列を制限する", async () => {
  const { wb } = sample();
  const stops: number[] = [];
  await runMacro(wb, `function main(book: Book) {
    const data = [{ n: 42, label: "123", valid: false }];
    const long = "${"x".repeat(513)}";
    const list = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21];
    console.log(list.length);
  }`, undefined, {
    lines: [5],
    pause: async ({ variables, line }) => {
      stops.push(line);
      const entry = (name: string) => variables.find(v => v.name === name);
      expect(entry("data")).toMatchObject({ kind: "array", length: 1, children: [
        { name: "0", kind: "object", children: [
          { name: "n", kind: "number", value: "42" },
          { name: "label", kind: "string", value: "123" },
          { name: "valid", kind: "boolean", value: "false" },
        ] },
      ] });
      expect(entry("long")).toMatchObject({ value: "x".repeat(512), truncated: true });
      expect(entry("list")).toMatchObject({ length: 21, truncated: true });
      expect(entry("list")?.children).toHaveLength(20);
      return true;
    },
  });
  expect(stops).toEqual([5]);
});
