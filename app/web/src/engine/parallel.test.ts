import { expect, it, vi } from "vitest";
import { ensureWorkers, requestWorker, terminateWorkers } from "./parallel";

it("同じ操作では必要な台数だけ再利用し、破棄時に応答待ちも解除する", async () => {
  const terminate = vi.fn();
  const createWorker = vi.fn(() => ({ terminate, postMessage() {} }) as unknown as Worker);
  const pool: Worker[] = [];
  const group = { concurrency: 3, createWorker };
  expect(ensureWorkers(group, pool, 2)).toBe(true);
  expect(ensureWorkers(group, pool, 2)).toBe(true);
  expect(createWorker).toHaveBeenCalledTimes(2);
  const response = requestWorker(pool[0]!, {}, []);
  terminateWorkers(pool);
  terminateWorkers(pool);
  expect(terminate).toHaveBeenCalledTimes(2);
  await expect(response).resolves.toBeNull();
});

it("起動途中で失敗したら作成済みの子を破棄し、中断済みなら作成しない", () => {
  const pool: Worker[] = [];
  const terminate = vi.fn();
  const createWorker = vi.fn((): Worker => { throw new Error("起動失敗"); })
    .mockReturnValueOnce({ terminate } as unknown as Worker);
  const group = { concurrency: 3, createWorker };
  expect(ensureWorkers(group, pool)).toBe(false);
  expect(terminate).toHaveBeenCalledOnce();
  expect(pool).toHaveLength(0);
  expect(ensureWorkers({ ...group, signal: AbortSignal.abort() }, pool)).toBe(false);
  expect(createWorker).toHaveBeenCalledTimes(2);
});
