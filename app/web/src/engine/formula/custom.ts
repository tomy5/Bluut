// ユーザー定義関数はブックを開くときにも再計算する。ソースは実行せず、許可した構文だけを
// 引数とローカル変数から値を返す式に変換する。外部の API や任意のプロパティにはアクセスさせない。
import { validFunctionName, type FunctionInfo } from "../../shared/functionInfo";
import type * as TS from "typescript-browser";
import { functionErrors } from "../../shared/i18n/custom";
import { msg } from "../../shared/i18n";
import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import { FUNCTION_NAMES, RowError } from "./compile";
import { FormulaError } from "./parse";

type Scalar = number | string | boolean;
type Kind = "number" | "boolean" | "text";
type Expression = { kind: Kind; read: (slots: Scalar[]) => Scalar };
type Statement = { returns: boolean; run: (slots: Scalar[]) => Scalar | undefined };
type Scope = Map<string, Expression>;
type CustomFunction = {
  info: FunctionInfo;
  signature: string;
  params: { kind: Kind }[];
  result: { kind: Kind };
  evaluate: (args: Scalar[]) => Scalar | RowError;
};
export type CustomFunctions = ReadonlyMap<string, CustomFunction>;

const math = new Map<string, (x: number) => number>([
  ["floor", Math.floor], ["ceil", Math.ceil], ["round", Math.round], ["trunc", Math.trunc],
  ["abs", Math.abs], ["sqrt", Math.sqrt], ["sign", Math.sign], ["log", Math.log], ["exp", Math.exp],
]);

export const functionMathNames = [...math.keys(), "min", "max", "pow"];

// 保存時は位置を含む文言を表示し、エディタでは同じ位置に移動できるようにする。
export class FunctionError extends FormulaError {
  constructor(readonly reason: string, readonly position?: { start: number; length: number; line: number; column: number }) {
    super(position ? `${functionErrors().location(position.line, position.column)}  ${reason}` : reason);
  }
}

function bounded(value: string): string {
  if (value.length > MAX_TEXT_LENGTH) throw new RowError(functionErrors().limit);
  return value;
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new RowError(msg.formulaCheck.notFinite);
  return value;
}

export async function compileFunctions(source: string): Promise<CustomFunctions> {
  if (source.length > 32_768) throw new FunctionError(functionErrors().limit);
  if (!source.trim()) return new Map();
  const ts = (await import("typescript-browser")).default;
  try {
    return compile(ts, source);
  } catch (error) {
    if (error instanceof RangeError) throw new FunctionError(functionErrors().limit);
    throw error;
  }
}

function compile(ts: typeof TS, source: string): CustomFunctions {
  const errors = functionErrors();
  const file = ts.createSourceFile("functions.ts", source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  function failAt(start: number, length: number, reason: string): never {
    const { line, character } = file.getLineAndCharacterOfPosition(start);
    throw new FunctionError(reason, { start, length, line: line + 1, column: character + 1 });
  }
  function fail(node: TS.Node, reason: string): never {
    failAt(node.getStart(file), node.getWidth(file), reason);
  }
  // 構文エラーから回復して補われたトークンを受け入れない。外部ファイルは一切読まない。
  const host: TS.CompilerHost = {
    getSourceFile: (path) => path === file.fileName ? file : undefined,
    getDefaultLibFileName: () => "", writeFile: () => {}, getCurrentDirectory: () => "",
    getCanonicalFileName: (path) => path, useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n", fileExists: () => false, readFile: () => undefined,
  };
  const program = ts.createProgram([file.fileName], { noLib: true, noResolve: true, types: [] }, host);
  const [diagnostic] = program.getSyntacticDiagnostics(file);
  if (diagnostic) failAt(diagnostic.start ?? 0, diagnostic.length ?? 0, errors.syntax);

  const K = ts.SyntaxKind;
  function kind(node: TS.Node, type: TS.TypeNode | undefined): Kind {
    if (type?.kind === K.NumberKeyword) return "number";
    if (type?.kind === K.StringKeyword) return "text";
    if (type?.kind === K.BooleanKeyword) return "boolean";
    fail(node, errors.type);
  }

  const typeName = (value: Kind) => value === "text" ? "string" : value;
  const check = msg.formulaCheck;
  function arity(node: TS.CallExpression, min: number, max: number, usage: string): void {
    const n = node.arguments.length;
    if (n >= min && n <= max) return;
    const want = min === max ? check.wantExact(min) : max === Infinity ? check.wantAtLeast(min) : check.wantRange(min, max);
    fail(node, check.argCount(node.expression.getText(file), want, n, usage));
  }

  function expr(node: TS.Expression, scope: Scope, expected?: Kind): Expression {
    const value = expression(node, scope);
    if (expected && expected !== value.kind) fail(node, check.needType(node.getText(file), typeName(expected), typeName(value.kind)));
    return value;
  }

  function expression(node: TS.Expression, scope: Scope): Expression {
    if (ts.isParenthesizedExpression(node)) return expr(node.expression, scope);
    if (ts.isNumericLiteral(node)) {
      const n = Number(node.text);
      if (!Number.isFinite(n)) fail(node, errors.mismatch);
      return { kind: "number", read: () => n };
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const s = node.text;
      return { kind: "text", read: () => s };
    }
    if (ts.isTemplateExpression(node)) {
      const head = node.head.text;
      const spans = node.templateSpans.map(span => ({
        value: expr(span.expression, scope), suffix: span.literal.text,
      }));
      return { kind: "text", read: (s) => {
        let text = head;
        for (const { value, suffix } of spans) {
          const part = String(value.read(s));
          if (text.length + part.length + suffix.length > MAX_TEXT_LENGTH) throw new RowError(functionErrors().limit);
          text += part + suffix;
        }
        return text;
      } };
    }
    if (node.kind === K.TrueKeyword || node.kind === K.FalseKeyword) {
      const b = node.kind === K.TrueKeyword;
      return { kind: "boolean", read: () => b };
    }
    if (ts.isIdentifier(node)) return scope.get(node.text) ?? fail(node, errors.variable);
    if (ts.isConditionalExpression(node)) {
      const test = expr(node.condition, scope, "boolean");
      const yes = expr(node.whenTrue, scope);
      const no = expr(node.whenFalse, scope, yes.kind);
      return { kind: yes.kind, read: (s) => test.read(s) ? yes.read(s) : no.read(s) };
    }
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === K.ExclamationToken) {
        const value = expr(node.operand, scope, "boolean");
        return { kind: "boolean", read: (s) => !value.read(s) };
      }
      if (node.operator === K.MinusToken || node.operator === K.PlusToken) {
        const value = expr(node.operand, scope, "number");
        return node.operator === K.PlusToken ? value : { kind: "number", read: (s) => -value.read(s) };
      }
    }
    if (ts.isPropertyAccessExpression(node) && !node.questionDotToken && node.name.text === "length") {
      const text = expr(node.expression, scope, "text");
      return { kind: "number", read: s => String(text.read(s)).length };
    }
    if (ts.isCallExpression(node) && !node.questionDotToken && !node.typeArguments) {
      const access = node.expression;
      if (ts.isIdentifier(access)) {
        if (scope.has(access.text)) fail(access, errors.variable);
        if ((access.text === "Number" || access.text === "String") && !sources.has(access.text.toUpperCase())) {
          arity(node, 1, 1, access.text + "(value)");
          const arg = expr(node.arguments[0]!, scope);
          return access.text === "String"
            ? { kind: "text", read: s => String(arg.read(s)) }
            : { kind: "number", read: s => finite(Number(arg.read(s))) };
        }
        const target = definitions.get(access.text.toUpperCase());
        if (!target) fail(access, errors.variable);
        arity(node, target.params.length, target.params.length, target.signature);
        const args = node.arguments.map((a, i) => expr(a, scope, target.params[i]!.kind));
        return { kind: target.result.kind, read: s => {
          const value = target.evaluate(args.map(arg => arg.read(s)));
          if (value instanceof RowError) throw value;
          return value;
        } };
      }
      if (!ts.isPropertyAccessExpression(access) || access.questionDotToken) fail(access, errors.unsupported);
      const name = access.name.text;
      if (ts.isIdentifier(access.expression) && access.expression.text === "Math") {
        const fn = math.get(name);
        const count = fn ? 1 : name === "pow" ? 2 : name === "min" || name === "max" ? Infinity : 0;
        if (!count) fail(access.name, errors.unsupported);
        arity(node, count === 2 ? 2 : 1, count, "Math." + name + (fn ? "(x)" : count === 2 ? "(x, y)" : "(x, …)"));
        const args = node.arguments.map(a => expr(a, scope, "number"));
        if (fn) return { kind: "number", read: s => finite(fn(Number(args[0]!.read(s)))) };
        if (name === "pow") return { kind: "number", read: s => finite(Math.pow(Number(args[0]!.read(s)), Number(args[1]!.read(s)))) };
        const select = name === "min" ? Math.min : Math.max;
        return { kind: "number", read: s => select(...args.map(a => Number(a.read(s)))) };
      }
      const receiver = expr(access.expression, scope, "text");
      const text = (s: Scalar[]) => String(receiver.read(s));
      const arg = (i: number, type: Kind) => expr(node.arguments[i]!, scope, type);
      if (name === "trim" || name === "toUpperCase" || name === "toLowerCase") {
        arity(node, 0, 0, name + "()");
        return { kind: "text", read: s => bounded(text(s)[name]()) };
      }
      if (name === "includes" || name === "startsWith" || name === "endsWith") {
        arity(node, 1, 2, name + "(value, position?)");
        const value = arg(0, "text");
        const position = node.arguments.length > 1 && arg(1, "number");
        return { kind: "boolean", read: s => text(s)[name](String(value.read(s)), position ? Number(position.read(s)) : undefined) };
      }
      if (name === "slice") {
        arity(node, 0, 2, "slice(start?, end?)");
        const [start, end] = node.arguments.map(a => expr(a, scope, "number"));
        return { kind: "text", read: s => text(s).slice(start ? Number(start.read(s)) : 0, end ? Number(end.read(s)) : undefined) };
      }
      if (name === "replace") {
        arity(node, 2, 2, "replace(search, replacement)");
        const search = arg(0, "text"), replacement = arg(1, "text");
        // 置換文字列はそのまま使う。$ を含む長い文字列の反復展開を避ける。
        return { kind: "text", read: s => {
          const input = text(s), key = String(search.read(s)), value = String(replacement.read(s));
          return bounded(input.replace(key, () => value));
        } };
      }
      if (name === "padStart") {
        arity(node, 1, 2, "padStart(length, fill?)");
        const length = arg(0, "number"), fill = node.arguments.length > 1 && arg(1, "text");
        return { kind: "text", read: s => {
          const input = text(s), size = Number(length.read(s));
          if (size > MAX_TEXT_LENGTH) throw new RowError(functionErrors().limit);
          return input.padStart(size, fill ? String(fill.read(s)) : " ");
        } };
      }
      fail(access.name, errors.unsupported);
    }
    if (ts.isBinaryExpression(node)) {
      const a = expr(node.left, scope);
      const b = expr(node.right, scope, a.kind);
      const op = node.operatorToken.kind;
      if (op === K.EqualsEqualsEqualsToken) return { kind: "boolean", read: (s) => a.read(s) === b.read(s) };
      if (op === K.ExclamationEqualsEqualsToken) return { kind: "boolean", read: (s) => a.read(s) !== b.read(s) };
      if (a.kind === "boolean") {
        if (op === K.AmpersandAmpersandToken) return { kind: "boolean", read: (s) => a.read(s) && b.read(s) };
        if (op === K.BarBarToken) return { kind: "boolean", read: (s) => a.read(s) || b.read(s) };
        fail(node, errors.mismatch);
      }
      if (op === K.LessThanToken) return { kind: "boolean", read: (s) => a.read(s) < b.read(s) };
      if (op === K.GreaterThanToken) return { kind: "boolean", read: (s) => a.read(s) > b.read(s) };
      if (op === K.LessThanEqualsToken) return { kind: "boolean", read: (s) => a.read(s) <= b.read(s) };
      if (op === K.GreaterThanEqualsToken) return { kind: "boolean", read: (s) => a.read(s) >= b.read(s) };
      if (a.kind === "text" && op === K.PlusToken) {
        return { kind: "text", read: (s) => {
          const x = String(a.read(s)), y = String(b.read(s));
          if (x.length + y.length > MAX_TEXT_LENGTH) throw new RowError(functionErrors().limit);
          return x + y;
        } };
      }
      if (a.kind !== "number") fail(node, errors.mismatch);
      const numeric = (f: (x: number, y: number) => number): Expression => ({
        kind: "number", read: (s) => finite(f(Number(a.read(s)), Number(b.read(s)))),
      });
      switch (op) {
        case K.PlusToken: return numeric((x, y) => x + y);
        case K.MinusToken: return numeric((x, y) => x - y);
        case K.AsteriskToken: return numeric((x, y) => x * y);
        case K.AsteriskAsteriskToken: return numeric((x, y) => x ** y);
        case K.SlashToken:
        case K.PercentToken:
          return numeric((x, y) => {
            if (y === 0) throw new RowError(msg.formulaCheck.divByZero);
            return op === K.SlashToken ? x / y : x % y;
          });
      }
    }
    fail(node, errors.unsupported);
  }

  const definitions = new Map<string, CustomFunction>();
  const sources = new Map<string, {
    declaration: TS.FunctionDeclaration;
    nodes: number;
    calls: TS.Identifier[];
  }>();
  for (const declaration of file.statements) {
    if (!ts.isFunctionDeclaration(declaration) || !declaration.name || !declaration.body ||
        declaration.asteriskToken || declaration.typeParameters ||
        declaration.modifiers?.some((m) => m.kind !== K.ExportKeyword)) fail(declaration, errors.declaration);
    const name = declaration.name.text.toUpperCase();
    if (sources.has(name) || !validFunctionName(declaration.name.text, FUNCTION_NAMES)) fail(declaration.name, errors.name);
    if (sources.size >= 32 || declaration.parameters.length > 16) fail(declaration, errors.limit);
    const calls: TS.Identifier[] = [];
    let nodes = 0;
    function checkSize(n: TS.Node): void {
      if (++nodes > 512) fail(declaration, errors.limit);
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) calls.push(n.expression);
      ts.forEachChild(n, checkSize);
    }
    checkSize(declaration);
    sources.set(name, { declaration, nodes, calls });
  }

  // 呼び出し先から順に検査する。呼び出す回数を含めて数え、短いコードでの指数的な実行を防ぐ。
  const pending = new Set<string>();
  const costs = new Map<string, number>();
  function build(name: string): number {
    const previous = costs.get(name);
    if (previous !== undefined) return previous;
    pending.add(name);
    const { declaration, nodes, calls } = sources.get(name)!;
    const callSites: FunctionInfo["callSites"] = [];
    let cost = nodes;
    for (const id of calls) {
      const callee = id.text.toUpperCase();
      if (!sources.has(callee)) continue;
      if (pending.has(callee)) fail(id, errors.cycle);
      cost += build(callee);
      if (cost > 4096) fail(id, errors.limit);
      callSites.push({ name: callee, start: id.getStart(file), end: id.end });
    }
    pending.delete(name);
    costs.set(name, cost);
    const result = kind(declaration, declaration.type);
    const scope: Scope = new Map();
    let slot = 0;
    function bind(local: Scope, id: TS.BindingName, type: Kind): number {
      if (!ts.isIdentifier(id) || id.text === "Math" || id.text === "this" || local.has(id.text)) fail(id, errors.variable);
      const index = slot++;
      local.set(id.text, { kind: type, read: (s) => s[index]! });
      return index;
    }
    const params = declaration.parameters.map((p) => {
      if (p.dotDotDotToken || p.initializer || p.questionToken || p.modifiers) fail(p, errors.type);
      const type = kind(p, p.type);
      bind(scope, p.name, type);
      return { kind: type };
    });

    // 変数の値は行ごとに別の配列に置き、各 const は一度だけ評価する。
    function statement(node: TS.Statement, local: Scope): Statement {
      if (ts.isBlock(node)) {
        const inner = new Map(local);
        const steps = node.statements.map((n) => statement(n, inner));
        return { returns: steps.some((step) => step.returns), run: (s) => {
          for (const step of steps) {
            const value = step.run(s);
            if (value !== undefined) return value;
          }
          return undefined;
        } };
      }
      if (ts.isReturnStatement(node) && node.expression) {
        const value = expr(node.expression, local, result);
        return { returns: true, run: value.read };
      }
      if (ts.isIfStatement(node)) {
        const condition = expr(node.expression, local, "boolean");
        const yes = statement(node.thenStatement, new Map(local));
        const no = node.elseStatement && statement(node.elseStatement, new Map(local));
        return { returns: yes.returns && !!no?.returns, run: (s) => condition.read(s) ? yes.run(s) : no?.run(s) };
      }
      if (ts.isVariableStatement(node) && !node.modifiers && node.declarationList.flags & ts.NodeFlags.Const) {
        const steps = node.declarationList.declarations.map((d) => {
          if (!d.initializer) fail(d, errors.variable);
          const value = expr(d.initializer, local, d.type ? kind(d, d.type) : undefined);
          return { index: bind(local, d.name, value.kind), value };
        });
        return { returns: false, run: (s) => {
          for (const { index, value } of steps) s[index] = value.read(s);
          return undefined;
        } };
      }
      fail(node, errors.unsupported);
    }

    const body = statement(declaration.body!, scope);
    if (!body.returns) fail(declaration.body!, errors.result);
    const signature = `${name}(${[...scope.keys()].join(", ")})`;
    const doc = ts.getJSDocCommentsAndTags(declaration).filter(ts.isJSDoc).at(-1);
    const descriptions = new Map<string, string>();
    for (const tag of doc?.tags ?? []) {
      if (ts.isJSDocParameterTag(tag)) descriptions.set(tag.name.getText(file), ts.getTextOfJSDocComment(tag.comment) ?? "");
    }
    const info: FunctionInfo = {
      name, usage: signature, description: ts.getTextOfJSDocComment(doc?.comment) ?? "",
      params: [...scope.keys()].map((key, index) => ({
        name: key, type: typeName(params[index]!.kind), description: descriptions.get(key) ?? "",
      })),
      result: typeName(result), start: declaration.getStart(file, true), end: declaration.end,
      nameStart: declaration.name!.getStart(file), nameEnd: declaration.name!.end,
      calls: [...new Set(callSites.map(site => site.name))], callSites,
    };
    definitions.set(name, {
      info, params, result: { kind: result }, signature,
      evaluate: (args) => {
        try {
          return body.run(args)!;
        } catch (error) {
          if (error instanceof RowError) return error;
          throw error;
        }
      },
    });
    return cost;
  }
  for (const name of sources.keys()) build(name);
  return new Map(Array.from(sources.keys(), name => [name, definitions.get(name)!]));
}
