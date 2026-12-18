import { afterEach, expect, it, vi } from "vitest";
import type { EngineMessage } from "../shared/protocol";
import { EngineClient } from "./engineClient";

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["error", "messageerror"])("%s で待機中の要求を終了し、後続の要求も保留・再送しない", async (kind) => {
  class MockWorker extends EventTarget { postMessage = vi.fn(); }
  const worker = new MockWorker();
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  const failed = vi.fn();
  const client = new EngineClient(() => {}, failed);
  const pending = Promise.allSettled([client.request({ type: "open" }), client.request({ type: "ping" })]);
  worker.dispatchEvent(new Event(kind));
  expect(client.hasPendingRequests).toBe(false);
  expect((await pending).map(r => r.status)).toEqual(["rejected", "rejected"]);
  const next = Promise.allSettled([client.request({ type: "ping" })]);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect((await next)[0]?.status).toBe("rejected");
  expect(client.failed).toBe(true);
  expect(failed).toHaveBeenCalledTimes(1);
});

it("応答の送信失敗を元の要求に返し、次の要求を順番どおりに実行する", async () => {
  const scope = new EventTarget();
  const sent: EngineMessage[] = [];
  const postMessage = (message: EngineMessage) => {
    if (message.id === 1 && message.kind === "result") throw new DOMException("clone", "DataCloneError");
    sent.push(message);
  };
  const reportError = vi.fn();
  vi.stubGlobal("self", Object.assign(scope, { postMessage, reportError }));
  // Worker 専用の型定義を DOM 側の型チェックに持ち込まない。
  await vi.importActual("../engine/worker");
  for (const id of [1, 2]) scope.dispatchEvent(new MessageEvent("message", { data: { id, type: "ping" } }));
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(sent.map(({ id, kind }) => [id, kind])).toEqual([[1, "error"], [2, "result"]]);
  scope.dispatchEvent(new Event("messageerror"));
  expect(reportError).toHaveBeenCalledTimes(1);
});
