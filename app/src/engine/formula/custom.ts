// ユーザー定義関数はブックを開くときにも再計算する。ソースは実行せず、許可した構文だけを
// 引数とローカル変数から値を返す式に変換する。関数呼び出しは指定した Math の演算に限る。
import type * as TS from "typescript-browser";
import { functionErrors } from "../../shared/i18n/custom";
import { msg } from "../../shared/i18n";
import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import { FUNCTION_NAMES, RowError, type Value, type ValueType } from "./compile";
import { FormulaError } from "./parse";

type Scalar = number | string | boolean;
type Kind = "number" | "boolean" | "text";
type Expression = { kind: Kind; read: (slots: Scalar[]) => Scalar };
type Statement = { returns: boolean; run: (slots: Scalar[]) => Scalar | undefined };
type Scope = Map<string, Expression>;
type CustomFunction = {
  signature: string;
  params: ValueType[];
  result: ValueType;
  evaluate: (args: Scalar[]) => Value;
};
export type CustomFunctions = ReadonlyMap<string, CustomFunction>;

const math = new Map<string, (x: number) => number>([
  ["floor", Math.floor], ["ceil", Math.ceil], ["round", Math.round], ["trunc", Math.trunc],
  ["abs", Math.abs], ["sqrt", Math.sqrt], ["sign", Math.sign],
]);

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new RowError(msg.formulaCheck.notFinite);
  return value;
}

export async function compileFunctions(source: string): Promise<CustomFunctions> {
  if (source.length > 32_768) throw new FormulaError(functionErrors().limit);
  if (!source.trim()) return new Map();
  const ts = (await import("typescript-browser")).default;
  try {
    return compile(ts, source);
  } catch (error) {
    if (error instanceof RangeError) throw new FormulaError(functionErrors().limit);
    throw error;
  }
}

function compile(ts: typeof TS, source: string): CustomFunctions {
  const errors = functionErrors();
  const file = ts.createSourceFile("functions.ts", source, ts.ScriptTarget.ESNext, false, ts.ScriptKind.TS);
  function fail(node: TS.Node, reason: string): never {
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
    throw new FormulaError(`${errors.location(line + 1, character + 1)}  ${reason}`);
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
  if (diagnostic) {
    const { line, character } = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    throw new FormulaError(`${errors.location(line + 1, character + 1)}  ${errors.syntax}`);
  }

  const K = ts.SyntaxKind;
  function kind(node: TS.Node, type: TS.TypeNode | undefined): Kind {
    if (type?.kind === K.NumberKeyword) return "number";
    if (type?.kind === K.StringKeyword) return "text";
    if (type?.kind === K.BooleanKeyword) return "boolean";
    fail(node, errors.type);
  }

  function expr(node: TS.Expression, scope: Scope, expected?: Kind): Expression {
    const value = expression(node, scope);
    if (expected && expected !== value.kind) fail(node, errors.mismatch);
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
    if (ts.isCallExpression(node) && !node.questionDotToken && !node.typeArguments && ts.isPropertyAccessExpression(node.expression)) {
      const access = node.expression;
      if (!access.questionDotToken && ts.isIdentifier(access.expression) && access.expression.text === "Math") {
        const name = access.name.text;
        const fn = math.get(name);
        const args = node.arguments.map((a) => expr(a, scope, "number"));
        if (fn && args.length === 1) return { kind: "number", read: (s) => finite(fn(Number(args[0]!.read(s)))) };
        if ((name === "min" || name === "max") && args.length >= 1) {
          const select = name === "min" ? Math.min : Math.max;
          return { kind: "number", read: (s) => select(...args.map((a) => Number(a.read(s)))) };
        }
      }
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
  for (const declaration of file.statements) {
    if (!ts.isFunctionDeclaration(declaration) || !declaration.name || !declaration.body ||
        declaration.asteriskToken || declaration.typeParameters ||
        declaration.modifiers?.some((m) => m.kind !== K.ExportKeyword)) fail(declaration, errors.declaration);
    const name = declaration.name.text.toUpperCase();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(declaration.name.text) || definitions.has(name) ||
        FUNCTION_NAMES.includes(name) || Object.hasOwn(msg.formulaAliases, name) ||
        ["TRUE", "FALSE", "AND", "OR", "NOT", "MATH"].includes(name)) fail(declaration.name, errors.name);
    if (definitions.size >= 32 || declaration.parameters.length > 16) fail(declaration, errors.limit);
    let nodes = 0;
    function checkSize(n: TS.Node): void {
      if (++nodes > 512) fail(declaration, errors.limit);
      ts.forEachChild(n, checkSize);
    }
    checkSize(declaration);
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

    const body = statement(declaration.body, scope);
    if (!body.returns) fail(declaration.body, errors.result);
    definitions.set(name, {
      params, result: { kind: result }, signature: `${name}(${[...scope.keys()].join(", ")})`,
      evaluate: (args) => {
        try {
          return body.run(args)!;
        } catch (error) {
          if (error instanceof RowError) return error;
          throw error;
        }
      },
    });
  }
  return definitions;
}
