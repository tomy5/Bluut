import type { SearchTask } from "../../shared/protocol";
import { searchBlock } from "./searchBlock";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = ({ data }: MessageEvent<SearchTask>) => {
  const hits = searchBlock(data);
  self.postMessage(hits, [hits.buffer]);
};
