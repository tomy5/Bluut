export type WorkerGroup = {
  createWorker: () => Worker;
  concurrency: number;
  signal?: AbortSignal;
};

// 同じ操作内の列・区間でだけ再利用し、操作をまたいで保持しない。
export function ensureWorkers(group: WorkerGroup, pool: Worker[], tasks = 3): boolean {
  if (group.signal?.aborted) return false;
  const count = Math.min(group.concurrency, tasks, 3);
  try {
    while (pool.length < count) pool.push(group.createWorker());
    return pool.length > 0;
  } catch {
    terminateWorkers(pool);
    return false;
  }
}

// terminate() 自体は応答を待つ Promise を解決しない。
const pending = new WeakMap<Worker, () => void>();

export function terminateWorkers(pool: Worker[]) {
  for (const worker of pool) {
    pending.get(worker)?.();
    worker.terminate();
  }
  pool.length = 0;
}

/** 各 Worker への依頼は1度に1件。失敗・中断・タイムアウト時は null を返し、呼び出し側で破棄する。 */
export function requestWorker<T>(worker: Worker, task: unknown, transfer: ArrayBuffer[], signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    const finish = (result: T | null) => {
      pending.delete(worker);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", failed);
      resolve(result);
    };
    const failed = () => finish(null);
    pending.set(worker, failed);
    const timeout = setTimeout(failed, 10_000);
    worker.onmessage = ({ data }: MessageEvent<T>) => finish(data);
    worker.onerror = (event) => { event.preventDefault(); failed(); };
    worker.onmessageerror = failed;
    signal?.addEventListener("abort", failed);
    try {
      worker.postMessage(task, transfer);
    } catch {
      failed();
    }
  });
}
