import type { MacroValue, MacroVariable } from "../../shared/protocol";

const precedence = new Map([
  ["===", 1], ["!==", 1],
  ["<", 2], [">", 2], ["<=", 2], [">=", 2],
  ["+", 3], ["-", 3], ["*", 4], ["/", 4], ["%", 4],
]);

function numeric(n: number): MacroValue {
  return { kind: "number", value: String(n) };
}

function calculate(left: MacroValue, op: string, right: MacroValue): MacroValue | undefined {
  if (!left.kind || !right.kind || left.truncated || right.truncated) return;
  for (const item of [left, right]) {
    if (item.kind === "array" || item.kind === "object" || item.kind === "opaque") return;
  }
  const a = left.kind === "number" ? Number(left.value) : left.value;
  const b = right.kind === "number" ? Number(right.value) : right.value;
  const bool = (v: boolean): MacroValue => ({ kind: "boolean", value: String(v) });
  if (op === "===" || op === "!==") {
    const equal = left.kind === right.kind && a === b;
    return bool(op === "===" ? equal : !equal);
  }
  if (op === "+" && (left.kind === "string" || right.kind === "string")) {
    const value = left.value + right.value;
    return value.length <= 512 ? { kind: "string", value } : undefined;
  }
  if (left.kind !== right.kind || (left.kind !== "number" && left.kind !== "string")) return;
  switch (op) {
    case "<": return bool(a < b);
    case ">": return bool(a > b);
    case "<=": return bool(a <= b);
    case ">=": return bool(a >= b);
  }
  if (typeof a !== "number" || typeof b !== "number") return;
  switch (op) {
    case "+": return numeric(a + b);
    case "-": return numeric(a - b);
    case "*": return numeric(a * b);
    case "/": return numeric(a / b);
    case "%": return numeric(a % b);
  }
}

function member(target: MacroValue, name: string) {
  if (name === "length") {
    if (target.kind === "array" && target.length !== undefined) return numeric(target.length);
    if (target.kind === "string" && !target.truncated) return numeric(target.value.length);
  }
  return target.children?.find(child => child.name === name);
}

// 停止時に受け取った値だけを読む。マクロの関数を呼んだり、JS のプロパティをたどったりしない。
export function evaluateWatch(expression: string, variables: MacroVariable[]): MacroValue | undefined {
  if (expression.length > 512) return;
  const tokens = expression.match(/[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?|"[^"\\\r\n]*"|'[^'\\\r\n]*'|===|!==|<=|>=|\+\+|--|\S/gu);
  if (!tokens) return;
  let i = 0;
  const peek = () => tokens[i] ?? "";
  const next = () => tokens[i++] ?? "";

  function primary(): MacroValue | undefined {
    const token = next();
    if (token === "(") {
      const grouped = parse(1);
      return next() === ")" ? grouped : undefined;
    }
    if (token === "-" || token === "+") {
      const operand = parse(5);
      if (operand?.kind !== "number") return;
      return numeric(Number(operand.value) * (token === "-" ? -1 : 1));
    }
    if (/^[\d.]/.test(token) && token !== ".") return numeric(Number(token));
    if (token.length >= 2 && /^["']/.test(token)) return { kind: "string", value: token.slice(1, -1) };
    if (token === "true" || token === "false") return { kind: "boolean", value: token };
    if (token === "null" || token === "undefined") return { kind: token, value: token };
    return variables.find(v => v.name === token);
  }

  function parse(min: number): MacroValue | undefined {
    let value = primary();
    while (value && (peek() === "." || peek() === "[")) {
      if (next() === ".") {
        const name = next();
        if (!/^[$_\p{ID_Start}]/u.test(name)) return;
        value = member(value, name);
      } else {
        const key = parse(1);
        if (next() !== "]" || !key || key.truncated || (key.kind !== "number" && key.kind !== "string")) return;
        value = member(value, key.value);
      }
    }
    while (value) {
      const priority = precedence.get(peek());
      if (!priority || priority < min) break;
      const op = next();
      const right = parse(priority + 1);
      if (!right) return;
      value = calculate(value, op, right);
    }
    return value;
  }

  const result = parse(1);
  return i === tokens.length ? result : undefined;
}
