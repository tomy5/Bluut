import { useCallback, useEffect, useRef, useState } from "react";
import { msg } from "../../shared/i18n";
import { deleteRecovery, listRecovery, recoverySetting, setRecoverySetting,
  type RecoveryCandidate, type RecoveryDraft } from "../../shared/recovery";
import type { EngineClient } from "../engineClient";
import { acquire, lockName, RecoverySession } from "./recoverySession";

type Options = {
  engine: EngineClient | null;
  ready: boolean;
  fileTab: boolean;
  describe: ConstructorParameters<typeof RecoverySession>[2];
  notice: (message: string) => void;
  error: (message: string) => void;
  confirm: (question: { title: string; message: string; confirmLabel: string; danger: boolean }) => Promise<boolean>;
  restore: (id: string, previous: boolean, draft?: RecoveryDraft) => Promise<boolean>;
};

export function useRecovery(options: Options) {
  const { engine, ready, fileTab } = options;
  const latest = useRef(options);
  latest.current = options;
  const [scope] = useState(() => encodeURIComponent(new URL(".", location.href).pathname.slice(1)));
  const [unavailable, setUnavailable] = useState(false);
  const [failed, warn] = useState(false);
  const [enabled, enable] = useState(true);
  const [candidates, list] = useState<RecoveryCandidate[]>([]);
  const [visible, show] = useState(false);
  const [busy, working] = useState(false);
  const session = useRef<RecoverySession | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const t = msg.recovery;

  const refresh = useCallback(async (startup = false) => {
    const current = session.current;
    if (!current) return;
    try {
      const generation = await recoverySetting(scope);
      if (current !== session.current) return;
      enable(!!generation);
      if (generation && !navigator.locks) throw new Error("Web Locks unavailable");
      setUnavailable(false);
      current.configure(generation);
      if (!generation) { list([]); show(false); return; }
      const records = await listRecovery(scope);
      const held = (await navigator.locks.query()).held ?? [];
      if (current !== session.current) return;
      const locked = new Set(held.map(l => l.name));
      const available = records.filter(c => !locked.has(lockName(c.id)));
      list(available);
      if (!available.length) show(false);
      else if (startup && !document.querySelector('[role="dialog"]')) show(true);
      if (startup) {
        try {
          const flag = "bluut.recoveryNotice:" + scope;
          if (!localStorage.getItem(flag)) {
            latest.current.notice(msg.recovery.notice);
            localStorage.setItem(flag, "1");
          }
        } catch { latest.current.notice(msg.recovery.notice); }
      }
    } catch { if (current === session.current) setUnavailable(true); }
  }, [scope]);

  useEffect(() => {
    if (!engine) return;
    const current = new RecoverySession(scope, engine, () => latest.current.describe(), warn);
    session.current = current;
    const off = engine.onEvent(event => {
      if (event.type === "recoveryChange") current.change(event.reset, event.dirty);
    });
    return () => { off(); current.stop(); session.current = null; };
  }, [engine, scope]);

  useEffect(() => {
    if (!ready) return;
    void refresh(true);
    const update = () => { void refresh(); };
    window.addEventListener("focus", update);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel(lockName(scope));
      channel.current.onmessage = update;
    }
    return () => {
      window.removeEventListener("focus", update);
      channel.current?.close();
      channel.current = null;
    };
  }, [ready, refresh, scope]);

  useEffect(() => {
    if (fileTab && ready) void refresh();
  }, [fileTab, ready, refresh]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    working(true);
    try { await action(); }
    catch { warn(true); }
    finally {
      working(false);
      channel.current?.postMessage(null);
      await refresh();
    }
  }

  // 別のタブで一覧表示後に復旧・再編集された記録を古い確認のまま消さない。
  async function claim(id: string) {
    const release = await acquire(id);
    if (!release) return null;
    try {
      const before = candidates.find(c => c.id === id);
      const now = (await listRecovery(scope)).find(c => c.id === id);
      if (before && now && before.current.time === now.current.time) return release;
      release();
      return null;
    } catch (error) {
      release();
      throw error;
    }
  }

  async function remove(id: string) {
    const release = await claim(id);
    if (!release) return options.error(t.busy);
    try { await deleteRecovery(id); }
    finally { release(); }
  }

  function menu(action: "toggle" | "restore" | "delete") {
    if (action === "restore") { show(true); return; }
    void run(async () => {
      if (action === "toggle") {
        if (enabled && !await options.confirm({ title: t.label, message: t.disable, confirmLabel: t.delete, danger: true })) return;
        await setRecoverySetting(scope, enabled ? null : crypto.randomUUID());
      } else if (await options.confirm({ title: t.label, message: t.confirmDelete, confirmLabel: t.delete, danger: true })) {
        for (const c of candidates) await remove(c.id);
      }
    });
  }

  const changeDraft = useCallback((draft?: RecoveryDraft) => session.current?.changeDraft(draft), []);
  return {
    failed: failed || unavailable, changeDraft, discard: () => session.current?.discard(),
    ribbon: { recoveryEnabled: enabled, hasRecovery: !!candidates.length, onRecovery: menu },
    dialog: visible && candidates.length ? {
      candidates, busy, onClose: () => show(false),
      onDiscard: (id: string) => run(async () => {
        show(false);
        if (await options.confirm({ title: t.title, message: t.confirmDiscard, confirmLabel: t.discard, danger: true })) await remove(id);
        show(true);
      }),
      onRestore: (id: string, previous: boolean) => run(async () => {
        const record = candidates.find(c => c.id === id);
        const meta = previous ? record?.previous : record?.current;
        const current = session.current;
        if (!meta || !current) return;
        const release = await claim(id);
        if (!release) { show(false); options.error(t.busy); return; }
        let adopted = false;
        try {
          if (await options.restore(id, previous, meta.draft)) {
            current.adopt(id, release, meta.draft);
            adopted = true;
          }
        } catch { options.error(t.restoreFailed); }
        finally { if (!adopted) release(); show(false); }
      }),
    } : null,
  };
}
