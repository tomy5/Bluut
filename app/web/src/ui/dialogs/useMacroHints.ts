import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { TableInfo } from "../../shared/protocol";
import type { MacroIssue, MacroHintRequest, MacroHintResult, MacroCandidate } from "../../shared/macroHints";
import { macroHintLabels } from "../../shared/i18n/macroHints";
import { runtimeMessages } from "../../shared/i18n/macroRuntime";

// 色付けした文字と入力欄は同じ位置。日本語やタブも実際の描画位置に合わせる。
function caretPosition(layer: HTMLElement, offset: number) {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const size = node.textContent?.length ?? 0;
    if (offset <= size) {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      const bounds = layer.getBoundingClientRect();
      if (rect.height) return { x: rect.left - bounds.left, y: rect.top - bounds.top };
    }
    offset -= size;
  }
  return { x: 12, y: 12 };
}

export function useMacroHints(
  input: RefObject<HTMLTextAreaElement | null>, overlay: RefObject<HTMLDivElement | null>,
  tables: TableInfo[] | undefined, text: string, disabled: boolean, onChange: (text: string) => void,
) {
  // textarea の選択範囲は CRLF でも改行を 1 文字として数える。
  const source = text.replace(/\r\n?/g, "\n");
  const worker = useRef<Worker | null>(null);
  const generation = useRef(0);
  const suggest = useRef<"automatic" | "manual" | null>(null);
  const [error, setError] = useState(false);
  const [issues, setIssues] = useState<MacroIssue[]>([]);
  const [menu, setMenu] = useState<{ items: MacroCandidate[]; x: number; y: number } | null>(null);
  const [index, setIndex] = useState(0);
  const [manual, setManual] = useState(0);
  const option = useRef<HTMLLIElement>(null);

  function dismiss() {
    suggest.current = null;
    setMenu(null);
  }

  const enabled = !!tables;
  useEffect(() => {
    if (!enabled) return;
    let service: Worker;
    try {
      service = new Worker(new URL("../../macro/hintsWorker.ts", import.meta.url), { type: "module" });
    } catch {
      setError(true);
      return;
    }
    worker.current = service;
    setError(false);
    service.onerror = () => setError(true);
    return () => { service.terminate(); worker.current = null; };
  }, [enabled]);

  useEffect(() => {
    if (!tables) return;
    worker.current?.postMessage({ tables: tables.map(({ name, columns }) => ({ name, columns })) } satisfies MacroHintRequest);
  }, [tables]);

  useEffect(() => {
    const service = worker.current;
    setMenu(null);
    setIssues([]);
    if (!service || disabled || !tables || source.length > 64_000) return;
    const id = ++generation.current;
    const timer = setTimeout(() => {
      const field = input.current;
      const caret = suggest.current && field && field.selectionStart === field.selectionEnd ? field.selectionStart : null;
      service.onmessage = ({ data }: MessageEvent<MacroHintResult>) => {
        if (data.id !== id || id !== generation.current || field?.value !== source) return;
        setIssues(data.issues);
        if (caret === null || !suggest.current || !overlay.current || !data.items.length ||
          document.activeElement !== field || field.selectionStart !== caret || field.selectionEnd !== caret) return;
        // 入力し終わった識別子の直後は Enter でそのまま改行できるようにする。
        if (suggest.current === "automatic" && data.items.some(item => source.slice(item.start, caret) === item.text)) return;
        setIndex(0);
        setMenu({ items: data.items, ...caretPosition(overlay.current, caret) });
      };
      service.postMessage({ id, source, caret } satisfies MacroHintRequest);
    }, suggest.current ? 90 : 250);
    return () => { clearTimeout(timer); generation.current++; };
  }, [source, tables, manual, disabled, input, overlay]);

  useEffect(() => { option.current?.scrollIntoView({ block: "nearest" }); }, [menu, index]);

  function insert(item: MacroCandidate) {
    const field = input.current;
    if (!field || disabled || field.value !== source) return;
    dismiss();
    field.focus();
    field.setRangeText(item.text, item.start, item.end, "end");
    onChange(field.value);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!enabled || disabled || event.nativeEvent.isComposing) return;
    if (event.ctrlKey && event.code === "Space") {
      suggest.current = "manual";
      setManual(n => n + 1);
    } else if (menu && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      setIndex(i => (i + (event.key === "ArrowUp" ? -1 : 1) + menu.items.length) % menu.items.length);
    } else if (menu && (event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
      insert(menu.items[index]!);
    } else if (menu && event.key === "Escape") {
      dismiss();
    } else {
      if (event.key.length > 1 && !["Shift", "Control", "Alt"].includes(event.key)) dismiss();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function edit(field: HTMLTextAreaElement) {
    const prefix = field.value.slice(0, field.selectionStart);
    suggest.current = enabled && !disabled && /[.\p{ID_Continue}$"']$/u.test(prefix) ? "automatic" : null;
    setMenu(null);
    onChange(field.value);
  }
  const warning = !enabled ? "" : source.length > 64_000 ? runtimeMessages().source : error ? macroHintLabels()[2] : "";
  return { issues, menu, warning, index, option, dismiss, insert, onKeyDown, edit };
}
