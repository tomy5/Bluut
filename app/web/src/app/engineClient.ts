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
  private failure: Error | null = null;
  get failed(): boolean { return this.failure !== null; }
  get hasPendingRequests(): boolean { return this.pending.size > 0; }

  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private readonly eventListeners = new Set<(event: EngineEvent) => void>();

  constructor(
    fitEdited: (table: TableInfo, columns: EditedWidthSamples["columns"]) => void,
    private readonly onFailure?: (error: Error) => void,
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
      switch (message.kind) {
        case "progress":
          entry.onProgress?.(message.loaded, message.total);
          return;
        case "partial":
          entry.onPartial?.(message.data);
          return;
        case "result":
          this.pending.delete(message.id);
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
          this.pending.delete(message.id);
          entry.reject(message.cancelled ? new DOMException(message.error, "AbortError") : new Error(message.error));
          return;
      }
    });
    // 要求を特定できない障害。未保存のブックを持つ Worker は再起動せず、編集を自動再送しない。
    this.worker.addEventListener("error", event => this.fail(new Error(event.message ? msg.app.engineError(event.message) : msg.shell.engineFailed)));
    this.worker.addEventListener("messageerror", () => this.fail(new Error(msg.app.engineError("messageerror"))));
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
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
        const transfer = body.type === "runMacro" && body.debug ? [body.debug.port] : [];
        this.worker.postMessage({ ...body, id, ...(signal && { cancellable: true }) }, transfer);
      });
    } finally {
      this.pending.delete(id);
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
