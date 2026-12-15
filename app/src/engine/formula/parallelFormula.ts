import type { FormulaTask, FormulaValues } from "../../shared/protocol";
import { requestWorker, type WorkerGroup } from "../parallel";
import { createColumn, TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { compileFormula, type Compiled } from "./compile";
import { parse, type Node } from "./parse";

// 送信するのは独立した行の数値だけ。エラーは親で再評価して言語と行番号を保つ。
function evaluateRange(formula: Compiled, start: number, end: number): FormulaValues | null {
  const result = new Float64Array(end - start);
  for (let i = start; i < end; i++) {
    const value = formula.evaluate(i);
    if (typeof value === "number" && Number.isFinite(value)) result[i - start] = value;
    else if (typeof value === "boolean") result[i - start] = Number(value);
    else if (value === null) result[i - start] = NaN;
    else return null;
  }
  return result;
}

export function evaluateTask({ source, today, inputs }: FormulaTask): FormulaValues | null {
  const columns = inputs.map(({ meta, values, nulls }) => {
    const data = createColumn(meta.type) as TypedColumn;
    data.loadValues(0, values);
    data.loadNullBytes(0, nulls);
    return { meta, data };
  });
  const formula = compileFormula(source, { today, column: (name) => columns.find(c => c.meta.name === name) ?? null });
  return evaluateRange(formula, 0, inputs[0]!.values.length);
}

// 単純な四則演算では転送の方が高くつく。
function operations(node: Node): number {
  if (node.k === "bin") return 1 + operations(node.a) + operations(node.b);
  if (node.k === "un") return 1 + operations(node.x);
  if (node.k === "call") return 1 + node.args.reduce((n, arg) => n + operations(arg), 0);
  return 0;
}

export async function parallelFormula(table: Table, column: TableColumn, formula: Compiled, today: number,
  group: WorkerGroup, workers: Worker[]): Promise<boolean> {
  const n = table.rowCount;
  if (n < 300_000 || table.slotCount !== n || group.concurrency < 2 || !(column.data instanceof TypedColumn)
    || formula.hasCustom || formula.volatile || formula.hasAggregate || formula.lookupTargets.size || formula.tableRefs.size
    || formula.constRefs.size || !formula.refs.size || formula.refs.size > 4) return false;
  const source = column.meta.formula!;
  if (operations(parse(source)) < 4) return false;
  const inputs = table.columns.filter(c => formula.refs.has(c.meta.id));
  if (inputs.some(c => !(c.data instanceof TypedColumn) || c.errors || c.meta.type === "choice")) return false;
  // スロット順に分割し、空値ビットの境界を合わせる。親も末尾の区間を計算する。
  const count = Math.min(3, group.concurrency);
  const width = Math.ceil(n / (count + 1) / 8) * 8;
  let success = false;
  try {
    while (workers.length < count) workers.push(group.createWorker());
    const pending = workers.map((worker, i) => {
      const start = width * i;
      const task: FormulaTask = {
        source, today,
        inputs: inputs.map(({ meta, data }) => ({
          meta, values: (data as TypedColumn).valueSlice(start, start + width),
          nulls: data.nullBytes(start, start + width),
        })),
      };
      const transfer = task.inputs.flatMap(c => [c.values.buffer as ArrayBuffer, c.nulls.buffer as ArrayBuffer]);
      return requestWorker<FormulaValues>(worker, task, transfer, group.signal);
    });
    const tail = evaluateRange(formula, count * width, n);
    const parts = await Promise.all(pending);
    if (!tail || parts.some(part => !(part instanceof Float64Array) || part.length !== width)) return false;
    // 全区間が成功するまで元の列には書き込まない。
    column.data.ensureLength(n);
    let slot = 0;
    for (const part of [...parts, tail]) {
      for (let i = 0; i < part!.length; i++, slot++) {
        const value = part![i]!;
        const raw = Number.isNaN(value) ? null : value;
        if (column.data.value(slot) !== raw) column.data.set(slot, raw);
      }
    }
    column.errors = undefined;
    success = true;
    return true;
  } catch {
    return false;
  } finally {
    // 失敗した Worker は次の列で再利用しない。
    if (!success) for (const worker of workers.splice(0)) worker.terminate();
  }
}
