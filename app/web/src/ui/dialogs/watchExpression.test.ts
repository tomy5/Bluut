import { expect, it } from "vitest";
import type { MacroVariable } from "../../shared/protocol";
import { evaluateWatch } from "./watchExpression";

const variables: MacroVariable[] = [
  { name: "i", kind: "number", value: "1" },
  { name: "単価", kind: "number", value: "120" },
  { name: "items", kind: "array", value: "[{count: 3}, …]", length: 20, truncated: true,
    children: [{ name: "0", kind: "object", value: "{count: 3}",
      children: [{ name: "count", kind: "number", value: "3" }] }] },
  { name: "text", kind: "string", value: "abc" },
  { name: "partial", kind: "string", value: "abc", truncated: true },
];

it("添字やプロパティは停止時の値から取り出し、展開用の子要素も返す", () => {
  expect(evaluateWatch("items[i - 1]", variables)).toEqual(variables[2]?.children?.[0]);
  expect(evaluateWatch("items[0].count * 単価", variables)?.value).toBe("360");
  expect(evaluateWatch("items[0]['count'] + items.length", variables)?.value).toBe("23");
});

it.each([
  ["単価 / 2 / 3", "20"],
  ["(i + 2) * -単価", "-360"],
  ["2 + i * 3 === 5", "true"],
  ["text.length <= 2", "false"],
  ['text + "!"', "abc!"],
  ['i !== "1"', "true"],
  ["i - -1", "2"],
  ["1e-2 + .5", "0.51"],
])("%s は演算の優先順位と値の型を保つ", (expression, value) => {
  expect(evaluateWatch(expression, variables)?.value).toBe(value);
});

it.each([
  "", "unknown", "items[1]", "items[0].constructor", "items.__proto__", "items.pop()", "i++",
  "i = 0", "i; i", "((i)", "i +", "items[i", "items..count", "partial.length", 'partial === "abc"',
  "items + 1", "i".repeat(513),
])("取得できない値や対象外の構文から結果を作らない（%s）", expression => {
  expect(evaluateWatch(expression, variables)).toBeUndefined();
});
