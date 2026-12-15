import type { DuplicateCount, DuplicateValues } from "../../shared/protocol";
import { countDuplicates } from "./countDuplicates";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = ({ data }: MessageEvent<DuplicateValues>) => {
  const count: DuplicateCount = countDuplicates(data);
  self.postMessage(count);
};
