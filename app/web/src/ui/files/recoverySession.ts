import { deleteRecovery, type RecoveryDraft, type RecoveryMeta } from "../../shared/recovery";
import type { EngineClient } from "../engineClient";

export const lockName = (key: string) => "bluut-recovery:" + key;
type Release = () => void;

// クラッシュ時はブラウザが解放する。復旧と削除の直前にも取り直し、一覧取得後の競合を防ぐ。
export function acquire(key: string): Promise<Release | null> {
  return new Promise((resolve, reject) => {
    navigator.locks.request(lockName(key), { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

type Owner = { key: string; release?: Release };
export class RecoverySession {
  private owner: Owner | undefined;
  // 別のブックを開いても、接続が切れたエディターの下書きは元の記録と一緒に保護する。
  private detached: Owner | undefined;
  private dirty = false;
  private draft: RecoveryDraft | undefined;
  private timer: number | undefined;
  private first = 0;
  private generation: string | null = null;
  private pending = Promise.resolve();

  constructor(private scope: string, private engine: EngineClient,
    private describe: () => Omit<RecoveryMeta, "time" | "generation" | "draft">,
    private warn: (failed: boolean) => void) {}

  configure(generation: string | null) {
    if (generation === this.generation) return;
    this.generation = generation;
    // 設定変更時の消去は全タブ共通のトランザクションで完了済み。
    this.stop();
    this.warn(false);
    this.schedule();
  }

  change(reset: boolean, dirty: boolean) {
    if (reset) {
      if (this.draft) {
        this.detached = this.owner;
        this.owner = undefined;
        this.draft = undefined;
      }
      void this.discard();
    }
    this.dirty = dirty;
    this.schedule();
  }

  changeDraft(draft?: RecoveryDraft) {
    if (!draft && this.detached) {
      this.remove(this.detached);
      this.detached = undefined;
      return;
    }
    if (draft?.index === this.draft?.index && draft?.name === this.draft?.name && draft?.source === this.draft?.source) return;
    this.draft = draft;
    this.schedule();
  }

  adopt(key: string, release: Release, draft?: RecoveryDraft) {
    this.stop();
    this.owner = { key, release };
    this.dirty = true;
    this.draft = draft;
    this.warn(false);
  }

  private cancel() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }

  stop() {
    this.cancel();
    this.owner?.release?.();
    this.owner = undefined;
    this.detached?.release?.();
    this.detached = undefined;
  }

  discard() {
    this.cancel();
    const owner = this.owner;
    this.owner = undefined;
    this.warn(false);
    if (owner) this.remove(owner);
    return this.pending;
  }

  private remove(owner: Owner) {
    // 進行中の書き込み完了後に消す。終了後の書き戻しや他タブでの誤復旧を防ぐ。
    this.pending = this.pending.then(() => deleteRecovery(owner.key))
      .catch(() => this.warn(true)).finally(() => owner.release?.());
  }

  private schedule() {
    if (!this.dirty && !this.draft) { void this.discard(); return; }
    if (!this.generation) return;
    const now = Date.now();
    if (this.timer === undefined) this.first = now;
    this.cancel();
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      const generation = this.generation;
      if (!generation) return;
      const owner: Owner = this.owner ??= { key: this.scope + "|" + crypto.randomUUID() };
      this.pending = this.pending.then(async () => {
        if (this.owner !== owner) return;
        if (!owner.release) {
          const release = await acquire(owner.key);
          if (!release) throw new Error("Recovery lock unavailable");
          if (this.owner !== owner) return release();
          owner.release = release;
        }
        const meta = { ...this.describe(), generation, time: Date.now(), ...(this.draft && { draft: this.draft }) };
        const result = await this.engine.request({ type: "recordRecovery", key: owner.key, meta });
        if (this.owner === owner) this.warn(!result.ok);
      }).catch(() => { if (this.owner === owner) this.warn(true); });
    }, Math.min(10_000, Math.max(0, this.first + 60_000 - now)));
  }
}
