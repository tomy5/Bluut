// 照らし合わせの受け持ち（MatchRunner）の2つの形。
// - LocalRunner：同じスレッドで照らし合わせる。正規表現でない検索（爆発しない）と、単体テストで使う
// - WorkerRunner：検索用の Worker に任せ、1回分が時間内に返ってこなければ Worker ごと止める（正規表現で使う）

import type { MatchRunner } from "./find";
import { SearchTimeoutError } from "./find";
import { compileSearch, type Matcher, type SearchOptions } from "./matcher";
import { msg } from "../../shared/i18n";

/** 照らし合わせの頼み（id と探す文字を除いたもの） */
export type MatchTask = { kind: "test"; texts: string[] } | { kind: "replace"; replacement: string; texts: string[] };

export type RunnerRequest = MatchTask & { id: number; options: SearchOptions };

export type RunnerResponse =
  | { id: number; ok: true; hits?: Uint8Array; replaced?: (string | null)[] }
  | { id: number; ok: false; message: string };

/** 同じ探す文字で何度も呼ばれるので、作った照らし合わせの道具を1つ覚えておく */
export function matcherCache(): (options: SearchOptions) => Matcher {
  let key = "";
  let cached: Matcher | null = null;
  return (options) => {
    const next = `${options.validation ? "v" : options.regex ? "r" : "p"}:${options.matchMode ?? "contains"}:${options.query}`;
    if (cached && key === next) return cached;
    const compiled = compileSearch(options);
    if (!compiled.ok) throw new Error(compiled.message);
    key = next;
    cached = compiled.matcher;
    return cached;
  };
}

/** 照らし合わせて、結果を作る（検索用の Worker と LocalRunner の両方で使う） */
export function runMatch(matcher: Matcher, request: MatchTask): { hits?: Uint8Array; replaced?: (string | null)[] } {
  if (request.kind === "test") {
    const hits = new Uint8Array(request.texts.length);
    for (let i = 0; i < request.texts.length; i++) hits[i] = matcher.test(request.texts[i]!) ? 1 : 0;
    return { hits };
  }
  return { replaced: request.texts.map((t) => matcher.replace(t, request.replacement)) };
}

export class LocalRunner implements MatchRunner {
  private readonly matcher = matcherCache();

  async test(options: SearchOptions, texts: string[]): Promise<Uint8Array> {
    return runMatch(this.matcher(options), { kind: "test", texts }).hits!;
  }

  async replace(options: SearchOptions, replacement: string, texts: string[]): Promise<(string | null)[]> {
    return runMatch(this.matcher(options), { kind: "replace", replacement, texts }).replaced!;
  }
}

/** 1回分（BLOCK_ROWS 個の文字）の照らし合わせを待つ時間 */
export const RUNNER_TIMEOUT_MS = 1000;

/**
 * 検索用の Worker に照らし合わせを任せる。返事が RUNNER_TIMEOUT_MS 以内に来なければ、Worker を止めて SearchTimeoutError。
 * 止めた Worker は捨て、次に使うときに作り直す
 */
export class WorkerRunner implements MatchRunner {
  private worker: Worker | null = null;
  private nextId = 1;
  private queue = Promise.resolve();
  private active: undefined | { id: number; resolve: (r: RunnerResponse) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

  constructor(
    private readonly create: () => Worker,
    private readonly timeoutMs = RUNNER_TIMEOUT_MS,
  ) {}

  async test(options: SearchOptions, texts: string[]): Promise<Uint8Array> {
    return (await this.send({ kind: "test", options, texts })).hits!;
  }

  async replace(options: SearchOptions, replacement: string, texts: string[]): Promise<(string | null)[]> {
    return (await this.send({ kind: "replace", options, replacement, texts })).replaced!;
  }

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const worker = this.create();
    worker.addEventListener("message", (event: MessageEvent<RunnerResponse>) => {
      const entry = this.active;
      if (entry?.id !== event.data.id) return;
      this.active = undefined;
      clearTimeout(entry.timer);
      entry.resolve(event.data);
    });
    worker.addEventListener("error", () => {
      if (worker === this.worker) this.stop(new Error(msg.check.searchWorkerStopped));
    });
    this.worker = worker;
    return worker;
  }

  private stop(error: Error): void {
    this.worker?.terminate();
    this.worker = null;
    if (this.active) {
      clearTimeout(this.active.timer);
      this.active.reject(error);
      this.active = undefined;
    }
  }

  // 検索と入力規則は同じ Worker を使う。待ち時間を計測せず、失敗しても次の依頼に進む。
  private send(body: MatchTask & { options: SearchOptions }) {
    const result = this.queue.then(() => this.execute(body));
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private async execute(body: MatchTask & { options: SearchOptions }): Promise<Extract<RunnerResponse, { ok: true }>> {
    const worker = this.ensure();
    const id = this.nextId++;
    const response = await new Promise<RunnerResponse>((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new SearchTimeoutError()), this.timeoutMs);
      this.active = { id, resolve, reject, timer };
      try {
        worker.postMessage({ ...body, id } as RunnerRequest);
      } catch (error) {
        this.stop(error instanceof Error ? error : new Error(msg.check.searchWorkerStopped));
      }
    });
    if (!response.ok) throw new Error(response.message);
    return response;
  }
}
