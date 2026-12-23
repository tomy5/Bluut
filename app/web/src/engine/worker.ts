/// <reference lib="webworker" />
import { msg } from "../shared/i18n";
import { readRecovery, writeRecovery } from "../shared/recovery";
import { createEngine } from "./handler";
import { WorkerRunner } from "./search/runner";
import { requestLane } from "../shared/protocol";
import type { EngineMessage, EngineCommand, EngineRequest } from "../shared/protocol";

declare const self: DedicatedWorkerGlobalScope;

const post = (message: EngineMessage) => self.postMessage(message);

const concurrency = Math.min(3, Math.max(0, (navigator.hardwareConcurrency || 1) - 1));
const engine = createEngine({
  recovery: { readRecovery, writeRecovery },
  onEvent: (event) => post({ id: 0, kind: "event", event }),
  formulaWorkers: {
    concurrency,
    createWorker: () => new Worker(new URL("./formula/formulaWorker.ts", import.meta.url), { type: "module" }),
  },
  sortWorkers: {
    concurrency,
    createWorker: () => new Worker(new URL("./query/sortWorker.ts", import.meta.url), { type: "module" }),
  },
  searchWorkers: {
    concurrency,
    createWorker: () => new Worker(new URL("./search/searchWorker.ts", import.meta.url), { type: "module" }),
  },
  dataCheckWorkers: {
    concurrency,
    createWorker: () => new Worker(new URL("./query/duplicateWorker.ts", import.meta.url), { type: "module" }),
  },
  // 正規表現は検索用の Worker で照らし合わせ、時間がかかりすぎたら Worker ごと止める（このエンジンは待たされない）
  createRegexRunner: () => new WorkerRunner(() => new Worker(new URL("./search/regexWorker.ts", import.meta.url), { type: "module" })),
});

// 結果を複製できなくても後続の操作を止めない。編集は適用済みかもしれないので再実行しない。
async function respond(request: EngineRequest, signal?: AbortSignal): Promise<void> {
  try {
    post(await engine.handle(request, post, signal));
  } catch (error) {
    try {
      post({ id: request.id, kind: "error", error: msg.app.engineError(error instanceof Error ? error.message : String(error)) });
    } catch (sendError) {
      self.reportError(sendError);
    }
  }
}

// 復元できない要求は id を読めないため、画面側の error ハンドラーで待機中の要求を終了する。
self.addEventListener("messageerror", () => self.reportError(new Error("messageerror")));

// 操作は届いた順に1つずつ処理する（読み込みの途中に編集が割り込まないように）
let queue: Promise<unknown> = Promise.resolve();
const backgroundChecks = new Map<"dataCheckStatus" | "duplicateColumns", AbortController>();
const cancellable = new Map<number, AbortController>();
self.addEventListener("message", (event: MessageEvent<EngineCommand>) => {
  const request = event.data;
  if (request.type === "cancelRequest") {
    cancellable.get(request.id)?.abort();
    return;
  }
  // 検索は順番待ちの外で少しずつ進める（探しているあいだも入力・保存・スクロールを待たせない）。
  // 探している途中で表が変わったら、検索の側でやめる
  const lane = requestLane(request.type);
  if (lane === "parallel") {
    void respond(request);
    return;
  }
  // 直前の編集までを同期的に取り出す。圧縮と書き込みの完了は後続の操作を待たせない。
  if (lane === "recovery") {
    queue = queue.then(() => { void respond(request); });
    return;
  }
  // 順番待ちの間に届く中止も受け取る。
  const check = lane === "serial" ? undefined : lane;
  const controller = request.cancellable || check ? new AbortController() : undefined;
  if (controller) cancellable.set(request.id, controller);
  queue = queue.then(() => {
    // 自動診断は直前の編集が済んでから開始し、後続の操作は待たせない。
    // 表を書き換える可能性がある処理の前に中止する。描画用の読み取りとは並行できる。
    if (check) backgroundChecks.get(check)?.abort();
    else if (request.type !== "getRows" && request.type !== "getEditText" &&
        request.type !== "countDuplicates" && request.type !== "duplicateCounts" && request.type !== "dataCheck") {
      for (const active of backgroundChecks.values()) active.abort();
    }
    const result = respond(request, controller?.signal).finally(() => {
      if (controller) cancellable.delete(request.id);
      if (check && backgroundChecks.get(check) === controller) backgroundChecks.delete(check);
    });
    if (check && controller) {
      backgroundChecks.set(check, controller);
      return;
    }
    return result;
  });
});
