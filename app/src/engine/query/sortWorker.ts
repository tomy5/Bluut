import type { SortRun } from "../../shared/protocol";
import { sortRun } from "./sortRun";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = ({ data }: MessageEvent<SortRun>) => {
  const positions = sortRun(data);
  self.postMessage(positions, [positions.buffer]);
};
