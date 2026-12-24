import { useEffectEvent, useLayoutEffect, useRef } from "react";

type Options = {
  hasUnsaved: boolean;
  protect: boolean;
  hasDraft: () => boolean;
  editingScripts: boolean;
  asking: boolean;
  confirmDiscard: () => Promise<boolean>;
};

export function useLeaveGuard({ hasUnsaved, protect, hasDraft, editingScripts, asking, confirmDiscard }: Options) {
  const leaving = useRef(false);
  const editing = useEffectEvent(hasDraft);
  const askBeforeReload = useEffectEvent(confirmDiscard);
  // 未保存表示と同じ描画で両方の保護を更新し、直後の操作を取りこぼさない。
  // 保存していない変更があるまま（裏で保存している途中も）閉じようとしたら、ブラウザの確認を出す（文言は変えられない）
  useLayoutEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current || (!protect && !editing())) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [protect]);

  // ⌘R / Ctrl+R / F5 で読み込み直すときは、ブラウザの確認の代わりに保存するかを聞く
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const reload = e.key === "F5" || ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "r");
      if (!reload) return;
      if (editingScripts) {
        e.preventDefault();
        return;
      }
      // 未確定の入力だけなら、フォーカスを移さずブラウザの確認で守る。
      if (!hasUnsaved) return;
      e.preventDefault();
      e.stopPropagation();
      if (asking) return;
      void askBeforeReload().then((ok) => {
        if (!ok) return;
        leaving.current = true;
        location.reload();
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [asking, editingScripts, hasUnsaved]);
}
