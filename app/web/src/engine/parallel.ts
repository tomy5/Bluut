export type WorkerGroup = {
  createWorker: () => Worker;
  concurrency: number;
  signal?: AbortSignal;
};

/** 各 Worker への依頼は1度に1件。失敗・中断・タイムアウト時は null を返し、呼び出し側で破棄する。 */
export function requestWorker<T>(worker: Worker, task: unknown, transfer: ArrayBuffer[], signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    const finish = (result: T | null) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", failed);
      resolve(result);
    };
    const failed = () => finish(null);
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
