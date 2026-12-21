import type { FunctionInfo } from "../../shared/functionInfo";
import { useImperativeHandle, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { editCode, replaceCode, pairCode } from "./scriptEditing";
import type { TableInfo } from "../../shared/protocol";
import type { MacroIssue, MacroHintRequest, MacroHintResult, MacroCandidate } from "../../shared/macroHints";
import { locale } from "../../shared/i18n";
import { functionErrors } from "../../shared/i18n/custom";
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

export type MacroFormatter = RefObject<(() => Promise<string>) | null>;

export function useMacroHints(
  formatRef: MacroFormatter,
  input: RefObject<HTMLTextAreaElement | null>, overlay: RefObject<HTMLDivElement | null>,
  tables: TableInfo[] | undefined, text: string, disabled: boolean, onChange: (text: string) => void,
  onEntries: (entries: string[]) => void, onFunctions?: (list: FunctionInfo[], source: string) => void,
) {
  // textarea の選択範囲は CRLF でも改行を 1 文字として数える。
  const source = text.replace(/\r\n?/g, "\n");
  const macro = tables !== undefined;
  const limit = macro ? 64_000 : 32_768;
  const worker = useRef<Worker | null>(null);
  const generation = useRef(0);
  const suggest = useRef<"automatic" | "manual" | null>(null);
  const [error, setError] = useState(false);
  const [issues, setIssues] = useState<MacroIssue[]>([]);
  const [menu, setMenu] = useState<{ items: MacroCandidate[]; x: number; y: number } | null>(null);
  const [index, setIndex] = useState(0);
  const [assistance, setAssistance] = useState<Pick<MacroHintResult, "braces" | "signature" | "folds">>({
    braces: [], signature: "", folds: [],
  });
  const [manual, setManual] = useState(0);
  const option = useRef<HTMLLIElement>(null);
  const moveFocus = useRef(false);

  function dismiss() {
    suggest.current = null;
    moveFocus.current = false;
    setMenu(null);
  }

  // 補完・診断と同じ Worker を使い、保存専用の返信先で結果を受け取る。
  useImperativeHandle(formatRef, () => () => {
    const service = worker.current;
    if (!service || error || text.length > limit) return Promise.resolve(text);
    return new Promise<string>(resolve => {
      const { port1, port2 } = new MessageChannel();
      const finish = (value: string) => {
        clearTimeout(timer);
        port1.close();
        resolve(value.length > limit ? text : value);
      };
      const timer = setTimeout(() => finish(text), 2000);
      port1.onmessage = ({ data }: MessageEvent<string>) => finish(data);
      try {
        service.postMessage({ source: text, format: port2 } satisfies MacroHintRequest, [port2]);
      } catch {
        finish(text);
      }
    });
  }, [text, error, limit]);

  useEffect(() => {
    let service: Worker;
    try {
      service = new Worker(new URL("../../macro/hintsWorker.ts", import.meta.url), { type: "module" });
    } catch {
      setError(true);
      return;
    }
    if (!macro) service.postMessage({ functions: true, locale } satisfies MacroHintRequest);
    worker.current = service;
    setError(false);
    service.onerror = () => setError(true);
    return () => { service.terminate(); worker.current = null; };
  }, [macro]);

  useEffect(() => {
    if (!tables) return;
    worker.current?.postMessage({ tables: tables.map(({ name, columns }) => ({ name, columns })) } satisfies MacroHintRequest);
  }, [tables]);

  useEffect(() => {
    const service = worker.current;
    setMenu(null);
    setIssues([]);
    setAssistance({ braces: [], signature: "", folds: [] });
    if (!service || disabled || source.length > limit) return;
    const id = ++generation.current;
    // 補完はすぐに返し、書きかけのコードの診断だけ入力が落ち着くまで待つ。
    const showAfter = performance.now() + 500;
    let diagnosticTimer: number | undefined;
    const timer = setTimeout(() => {
      const field = input.current;
      const cursor = field?.selectionStart ?? 0;
      const caret = suggest.current && field && field.selectionStart === field.selectionEnd ? field.selectionStart : null;
      service.onmessage = ({ data }: MessageEvent<MacroHintResult>) => {
        if (data.id !== id || id !== generation.current || field?.value !== source) return;
        if (field.selectionStart === cursor) {
          setAssistance({ braces: data.braces, folds: data.folds, signature: data.signature });
        } else {
          setAssistance(old => ({ ...old, folds: data.folds }));
          field.dispatchEvent(new Event("selectionchange"));
        }
        if (data.functions) onFunctions?.(data.functions, source);
        if (tables && !data.issues.length) onEntries(data.entries);
        if (data.issues.length) {
          diagnosticTimer = window.setTimeout(() => {
            if (id === generation.current && field.value === source) setIssues(data.issues);
          }, Math.max(0, showAfter - performance.now()));
        }
        if (caret === null || !suggest.current || !overlay.current || !data.items.length ||
          document.activeElement !== field || field.selectionStart !== caret || field.selectionEnd !== caret) return;
        // 入力し終わった識別子の直後は Enter でそのまま改行できるようにする。
        if (suggest.current === "automatic" && data.items.some(item => source.slice(item.start, caret) === item.text)) return;
        setIndex(0);
        setMenu({ items: data.items, ...caretPosition(overlay.current, caret) });
      };
      service.postMessage({ id, source, caret, cursor } satisfies MacroHintRequest);
    }, suggest.current ? 90 : 250);
    return () => {
      clearTimeout(timer);
      clearTimeout(diagnosticTimer);
      generation.current++;
    };
  }, [source, tables, limit, manual, disabled, input, overlay, onEntries]);

  useEffect(() => { option.current?.scrollIntoView({ block: "nearest" }); }, [menu, index]);

  // カーソルだけを動かしたときは診断や候補を消さずに括弧と引数を更新。
  useEffect(() => {
    const field = input.current;
    const service = worker.current;
    if (!field || !service || disabled || source.length > limit) return;
    let timer: number | undefined;
    let reply: MessagePort | undefined;
    function moved() {
      clearTimeout(timer);
      reply?.close();
      timer = window.setTimeout(() => {
        if (!field || field.value !== source || document.activeElement !== field) return;
        const { port1, port2 } = new MessageChannel();
        reply = port1;
        const cursor = field.selectionStart;
        port1.onmessage = ({ data }: MessageEvent<Pick<MacroHintResult, "signature" | "braces">>) => {
          port1.close();
          if (data && field.selectionStart === cursor && field.value === source) setAssistance(old => ({ ...old, ...data }));
        };
        service?.postMessage({ source, cursor, assist: port2 } satisfies MacroHintRequest, [port2]);
      }, 100);
    }
    field.addEventListener("selectionchange", moved);
    return () => { field.removeEventListener("selectionchange", moved); clearTimeout(timer); reply?.close(); };
  }, [input, source, limit, disabled]);

  function insert(item: MacroCandidate) {
    const field = input.current;
    if (!field || disabled || field.value !== source) return;
    field.focus();
    replaceCode(field, item.start, item.end, item.text);
    dismiss();
  }

  function complete() {
    if (disabled || !input.current) return;
    input.current.focus();
    suggest.current = "manual";
    setManual(n => n + 1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (disabled || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const comment = (event.ctrlKey || event.metaKey) && !event.altKey && event.key === "/";
    // 次の Tab だけブラウザに戻し、キーボードだけでも入力欄から離れられるようにする。
    if (moveFocus.current && plain && event.key === "Tab") {
      dismiss();
      return;
    }
    if (event.ctrlKey && event.code === "KeyM" && !event.altKey && !event.metaKey) {
      dismiss();
      moveFocus.current = true;
    } else if (event.ctrlKey && event.code === "Space") {
      complete();
    } else if (menu && plain && !event.shiftKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      setIndex(i => (i + (event.key === "ArrowUp" ? -1 : 1) + menu.items.length) % menu.items.length);
    } else if (menu && plain && (event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
      insert(menu.items[index]!);
    } else if (comment || (plain && (event.key === "Enter" || event.key === "Tab"))) {
      editCode(event.currentTarget, comment ? "comment" : event.key === "Enter" ? "enter" : event.shiftKey ? "outdent" : "indent");
      dismiss();
    } else if (plain && pairCode(event.currentTarget, event.key)) {
      setMenu(null);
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
    moveFocus.current = false;
    const prefix = field.value.slice(0, field.selectionStart);
    suggest.current = !disabled && /[.\p{ID_Continue}$"']$/u.test(prefix) ? "automatic" : null;
    setMenu(null);
    onChange(field.value);
  }
  const warning = text.length > limit ? (macro ? runtimeMessages().source : functionErrors().limit)
    : error ? macroHintLabels()[2] : "";
  return { ...assistance, issues, menu, warning, index, option, dismiss, insert, complete, onKeyDown, edit };
}
