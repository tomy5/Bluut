import type { EditedWidthSamples, TableInfo, EngineCommand, EngineEvent, EngineMessage, EngineRequestBody, EngineResult, EngineResultMap, FindFirst } from "../shared/protocol";
import { msg } from "../shared/i18n";

export type Progress = (loaded: number, total: number) => void;

type Pending = {
  resolve: (value: EngineResult) => void;
  reject: (reason: Error) => void;
  onProgress: Progress | undefined;
  onPartial: ((data: FindFirst) => void) | undefined;
};

// 計算エンジン（Web Worker）を起動し、リクエストを Promise で扱えるようにする
export class EngineClient {
  private readonly worker: Worker;
  private responseTimer: ReturnType<typeof setTimeout> | undefined;
  private waiting = false;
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
    private readonly onWaiting?: (waiting: boolean) => void,
  ) {
    this.worker = new Worker(new URL("../engine/worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker.addEventListener("message", (event: MessageEvent<EngineMessage>) => {
      const message = event.data;
      if (message.kind === "event") {
        this.resetWatch();
        for (const listener of this.eventListeners) listener(message.event);
        return;
      }
      const entry = this.pending.get(message.id);
      if (!entry) return;
      if (message.kind === "result" || message.kind === "error") this.pending.delete(message.id);
      this.resetWatch();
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

  // 複数要求で1つのタイマーを共有する。新たな要求の送信では待ち時間を延ばさない。
  // 長い計算を取り消したり、すでに反映されたかもしれない編集を再送したりしない。
  private resetWatch(): void {
    clearTimeout(this.responseTimer);
    if (this.waiting) {
      this.waiting = false;
      this.onWaiting?.(false);
    }
    if (!this.onWaiting || !this.pending.size || this.debugPaused) return;
    this.responseTimer = setTimeout(() => {
      this.waiting = true;
      this.onWaiting?.(true);
    }, 30_000);
  }

  setDebugPaused(paused: boolean): void {
    this.debugPaused = paused;
    this.resetWatch();
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
    this.resetWatch();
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
        this.pending.set(id, { resolve: resolve as Pending["resolve"], reject, onProgress, onPartial });
        if (this.pending.size === 1) this.resetWatch();
        const transfer = body.type === "runMacro" && body.debug ? [body.debug.port] : [];
        this.worker.postMessage({ ...body, id, ...(signal && { cancellable: true }) }, transfer);
      });
    } finally {
      // postMessage 自体が失敗した場合は受信処理を通らない。
      if (this.pending.delete(id) && !this.pending.size) this.resetWatch();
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
