import { requestLane } from "../shared/protocol";
import type { EditedWidthSamples, TableInfo, EngineCommand, EngineEvent, EngineMessage, EngineRequestBody, EngineResult, EngineResultMap, FindFirst } from "../shared/protocol";
import { msg } from "../shared/i18n";

export type Progress = (loaded: number, total: number) => void;

const RESPONSE_TIMEOUT = 30_000;
type Operation = EngineRequestBody["type"];

type Pending = {
  type: Operation;
  deadline?: number;
  resolve: (value: EngineResult) => void;
  reject: (reason: Error) => void;
  onProgress: Progress | undefined;
  onPartial: ((data: FindFirst) => void) | undefined;
};

// 計算エンジン（Web Worker）を起動し、リクエストを Promise で扱えるようにする
export class EngineClient {
  private readonly worker: Worker;
  private responseTimer: ReturnType<typeof setTimeout> | undefined;
  private waiting: Operation | null = null;
  private debugPaused = false;
  private failure: Error | null = null;
  get failed(): boolean { return this.failure !== null; }
  get hasPendingRequests(): boolean { return this.pending.size > 0; }

  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private readonly eventListeners = new Set<(event: EngineEvent) => void>();

  constructor(
    fitEdited: (table: TableInfo, columns: EditedWidthSamples["columns"]) => void,
    private readonly onFailure?: (error: Error) => void,
    private readonly onWaiting?: (waiting: Operation | null) => void,
  ) {
    this.worker = new Worker(new URL("../engine/worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker.addEventListener("message", (event: MessageEvent<EngineMessage>) => {
      const message = event.data;
      if (message.kind === "event") {
        for (const listener of this.eventListeners) listener(message.event);
        return;
      }
      const entry = this.pending.get(message.id);
      if (!entry) return;
      if (message.kind === "result" || message.kind === "error") this.pending.delete(message.id);
      else entry.deadline = performance.now() + RESPONSE_TIMEOUT;
      this.updateWatch();
      switch (message.kind) {
        case "progress":
          entry.onProgress?.(message.loaded, message.total);
          return;
        case "partial":
          entry.onPartial?.(message.data);
          return;
        case "result":
          try {
            if (message.fitSamples && "workbook" in message.result && message.result.workbook) {
              for (const { tableIndex, columns } of message.fitSamples) fitEdited(message.result.workbook.tables[tableIndex]!, columns);
            }
            entry.resolve(message.result);
          } catch (error) {
            entry.reject(error instanceof Error ? error : new Error(String(error)));
          }
          return;
        case "error":
          entry.reject(message.cancelled ? new DOMException(message.error, "AbortError") : new Error(message.error));
          return;
      }
    });
    // 要求を特定できない障害。未保存のブックを持つ Worker は再起動せず、編集を自動再送しない。
    this.worker.addEventListener("error", event => this.fail(new Error(event.message ? msg.app.engineError(event.message) : msg.shell.engineFailed)));
    this.worker.addEventListener("messageerror", () => this.fail(new Error(msg.app.engineError("messageerror"))));
  }

  // 監視は通知だけ。進捗は該当する要求の期限だけを延ばし、編集の中止や再送はしない。
  private updateWatch(): void {
    if (!this.onWaiting) return;
    clearTimeout(this.responseTimer);
    const now = performance.now();
    let blocked = false;
    let earliest = Infinity;
    let operation: Operation | null = null;
    for (const entry of this.pending.values()) {
      const lane = requestLane(entry.type);
      if (blocked && lane !== "parallel") continue;
      if (lane === "serial") blocked = true;
      if (entry.type === "runMacro" && this.debugPaused) {
        delete entry.deadline;
        continue;
      }
      // 順番待ちの時間は含めない。開始できた時点から計る。
      entry.deadline ??= now + RESPONSE_TIMEOUT;
      if (entry.deadline < earliest) {
        earliest = entry.deadline;
        operation = entry.type;
      }
    }
    const waiting = earliest <= now ? operation : null;
    if (this.waiting !== waiting) {
      this.waiting = waiting;
      this.onWaiting(waiting);
    }
    if (!waiting && operation) {
      this.responseTimer = setTimeout(() => this.updateWatch(), Math.ceil(earliest - now));
    }
  }

  setDebugPaused(paused: boolean): void {
    this.debugPaused = paused;
    this.updateWatch();
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
    this.updateWatch();
    this.onFailure?.(error);
  }

  /** onPartial：結果より先に届く途中の結果（検索の最初の1件） */
  async request<T extends EngineRequestBody>(
    body: T,
    onProgress?: Progress,
    onPartial?: (data: FindFirst) => void,
    signal?: AbortSignal,
  ): Promise<EngineResultMap[T["type"]]> {
    if (this.failure) throw this.failure;
    const id = this.nextId++;
    const cancel = () => this.worker.postMessage({ type: "cancelRequest", id } satisfies EngineCommand);
    signal?.throwIfAborted();
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      // 中止を送った時点で完了扱いにしない。すでに適用済みなら成功応答を画面へ反映する。
      return await new Promise<EngineResultMap[T["type"]]>((resolve, reject) => {
        this.pending.set(id, { type: body.type, resolve: resolve as Pending["resolve"], reject, onProgress, onPartial });
        this.updateWatch();
        const transfer = body.type === "runMacro" && body.debug ? [body.debug.port] : [];
        this.worker.postMessage({ ...body, id, ...(signal && { cancellable: true }) }, transfer);
      });
    } finally {
      // postMessage 自体が失敗した場合は受信処理を通らない。
      if (this.pending.delete(id)) this.updateWatch();
      signal?.removeEventListener("abort", cancel);
    }
  }

  /** Worker からの知らせ（保存の状態など）を受け取る */
  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  terminate(): void {
    this.worker.terminate();
    this.fail(new Error(msg.shell.engineTerminated));
  }
}
