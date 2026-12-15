import type { FormulaTask } from "../../shared/protocol";
import { evaluateTask } from "./parallelFormula";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = ({ data }: MessageEvent<FormulaTask>) => {
  const results = evaluateTask(data);
  self.postMessage(results, results ? [results.buffer] : []);
};
