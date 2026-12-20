import { afterEach, expect, it, vi } from "vitest";
import type { EngineMessage } from "../shared/protocol";
import { EngineClient } from "./engineClient";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function mockWorker() {
  class MockWorker extends EventTarget { postMessage = vi.fn(); }
  const worker = new MockWorker();
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  return worker;
}

it.each(["error", "messageerror"])("%s で待機中の要求を終了し、後続の要求も保留・再送しない", async (kind) => {
  const worker = mockWorker();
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

it("無応答だけを知らせ、操作を再送せず進捗や結果が届くたびに回復する", async () => {
  vi.useFakeTimers();
  const worker = mockWorker();
  const waiting = vi.fn();
  const client = new EngineClient(() => {}, undefined, waiting);
  const receive = (data: EngineMessage) => worker.dispatchEvent(new MessageEvent("message", { data }));
  const first = client.request({ type: "ping" });
  vi.advanceTimersByTime(29_999);
  const second = client.request({ type: "ping" });
  expect(waiting).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(waiting.mock.calls).toEqual([["ping"]]);
  expect(client.hasPendingRequests).toBe(true);
  expect(client.failed).toBe(false);
  receive({ id: 1, kind: "progress", loaded: 1, total: 2 });
  expect(waiting.mock.calls).toEqual([["ping"], [null]]);
  vi.advanceTimersByTime(25_000);
  receive({ id: 1, kind: "result", result: { protocolVersion: 1 } });
  expect(await first).toEqual({ protocolVersion: 1 });
  vi.advanceTimersByTime(29_999);
  expect(waiting).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(60_000);
  receive({ id: 2, kind: "result", result: { protocolVersion: 2 } });
  expect(await second).toEqual({ protocolVersion: 2 });
  vi.advanceTimersByTime(60_000);
  expect(waiting.mock.calls).toEqual([["ping"], [null], ["ping"], [null]]);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("ブレークポイントの待機を無応答と扱わず、障害時は遅延通知を解除する", async () => {
  vi.useFakeTimers();
  const worker = mockWorker();
  const waiting = vi.fn();
  const client = new EngineClient(() => {}, undefined, waiting);
  const pending = client.request({ type: "runMacro", mode: "workbook", name: "test" });
  client.setDebugPaused(true);
  vi.advanceTimersByTime(60_000);
  expect(waiting).not.toHaveBeenCalled();
  client.setDebugPaused(false);
  vi.advanceTimersByTime(30_000);
  expect(waiting).toHaveBeenCalledWith("runMacro");
  worker.dispatchEvent(new Event("messageerror"));
  await expect(pending).rejects.toThrow();
  expect(waiting.mock.calls).toEqual([["runMacro"], [null]]);
  expect(vi.getTimerCount()).toBe(0);
});

it("並行検索・保存状態・別の診断の応答で遅れを隠さず、遅い要求が複数なら順に知らせる", async () => {
  vi.useFakeTimers();
  const worker = mockWorker();
  const waiting = vi.fn();
  const client = new EngineClient(() => {}, undefined, waiting);
  const receive = (data: EngineMessage) => worker.dispatchEvent(new MessageEvent("message", { data }));
  const pending = Promise.allSettled([
    client.request({ type: "dataCheckStatus", tableId: "a" }),
    client.request({ type: "getRows", tableId: "a", start: 0, count: 1 }),
    client.request({ type: "find", tableId: "a", query: { query: "a", regex: false } }),
  ]);
  vi.advanceTimersByTime(20_000);
  receive({ id: 3, kind: "partial", data: { row: 2, col: 0 } });
  receive({ id: 0, kind: "event", event: { type: "saveStatus", status: "saved" } });
  vi.advanceTimersByTime(10_000);
  expect(waiting.mock.calls).toEqual([["dataCheckStatus"]]);
  receive({ id: 1, kind: "progress", loaded: 1, total: 2 });
  receive({ id: 1, kind: "error", error: "cancel", cancelled: true });
  expect(waiting.mock.calls).toEqual([["dataCheckStatus"], ["getRows"]]);
  receive({ id: 2, kind: "error", error: "read" });
  vi.advanceTimersByTime(19_999);
  expect(waiting).toHaveBeenLastCalledWith(null);
  vi.advanceTimersByTime(1);
  expect(waiting).toHaveBeenLastCalledWith("find");
  receive({ id: 3, kind: "error", error: "cancel", cancelled: true });
  await pending;
  expect(waiting).toHaveBeenLastCalledWith(null);
  expect(vi.getTimerCount()).toBe(0);
});

it("マクロ一時停止中は後続の編集も待機し、独立した検索の監視は続ける", async () => {
  vi.useFakeTimers();
  const worker = mockWorker();
  const waiting = vi.fn();
  const client = new EngineClient(() => {}, undefined, waiting);
  const pending = Promise.allSettled([
    client.request({ type: "runMacro", mode: "workbook", name: "test" }),
    client.request({ type: "undo" }),
    client.request({ type: "find", tableId: "a", query: { query: "a", regex: false } }),
  ]);
  vi.advanceTimersByTime(10_000);
  client.setDebugPaused(true);
  vi.advanceTimersByTime(20_000);
  expect(waiting.mock.calls).toEqual([["find"]]);
  worker.dispatchEvent(new Event("messageerror"));
  await pending;
  expect(waiting).toHaveBeenLastCalledWith(null);
  expect(vi.getTimerCount()).toBe(0);
});
