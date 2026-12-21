import { replaceCode } from "./scriptEditing";
import type { MacroIssue } from "../../shared/macroHints";
import type { FunctionInfo } from "../../shared/functionInfo";
import { createPortal } from "react-dom";
import { MacroFind } from "./MacroFind";
import { SearchIcon, MacroIcon } from "../components/icons";
import type { TableInfo } from "../../shared/protocol";
import { macroHintLabels } from "../../shared/i18n/macroHints";
import { useMacroHints, type MacroFormatter } from "./useMacroHints";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject, type ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { debugMessages } from "../../shared/i18n/debug";

// 編集途中でも色を付けられるよう、コンパイラを読み込まずにコメントや文字列を先に拾う。
const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\r\n])*"?|'(?:\\[\s\S]|[^'\\\r\n])*'?|`(?:\\[\s\S]|[^`\\])*`?|[\p{ID_Start}_$][\p{ID_Continue}$]*|0[xX][\da-fA-F_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d+)(?:[eE][+-]?\d+)?/gu;
const keywords = new Set("as async await break case catch class const continue default do else export extends finally for from function if import in instanceof interface let new of return switch this throw try type typeof var while".split(" "));
const types = new Set("any boolean number string null undefined void true false unknown never Book Table Array Math console".split(" "));

function highlight(text: string, startMatch: number, size: number, braces: number[], issues: MacroIssue[]) {
  const marks = [
    ...braces.map(start => ({ start, end: start + 1, kind: "script-brace" })),
    ...issues.map(issue => ({ start: Math.min(issue.start, text.length - 1), end: issue.start + Math.max(issue.length, 1), kind: "script-issue" })),
  ].sort((a, b) => a.start - b.start);
  let index = 0;
  // 入力欄と一文字ずつ重ねるため、装飾で文字を増減させない。
  function decorate(start: number, end: number) {
    if (!marks.length) return text.slice(start, end);
    const runs: ReactNode[] = [];
    while (index < marks.length && start < end) {
      const mark = marks[index]!;
      if (mark.start >= end) break;
      if (mark.end <= start) { index++; continue; }
      if (mark.start > start) runs.push(text.slice(start, mark.start));
      const to = Math.min(mark.end, end);
      runs.push(<span key={index} className={mark.kind}>{text.slice(Math.max(start, mark.start), to)}</span>);
      start = to;
    }
    runs.push(text.slice(start, end));
    return runs;
  }
  function paint(start: number, end: number) {
    const left = Math.max(start, startMatch);
    const right = Math.min(end, startMatch + size);
    if (startMatch < 0 || left >= right) return decorate(start, end);
    return <span key={start}>{decorate(start, left)}<mark>{decorate(left, right)}</mark>{decorate(right, end)}</span>;
  }
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const word = match[0];
    const start = match.index;
    const kind = word.startsWith("/") ? "comment"
      : /^["'`]/.test(word) ? "string"
      : /^[\d.]/.test(word) ? "number"
      : keywords.has(word) ? "keyword"
      : types.has(word) ? "type"
      : text[start + word.length] === "(" ? "function"
      : null;
    if (!kind) continue;
    if (start > end) parts.push(paint(end, start));
    parts.push(<span key={start} className={`script-${kind}`}>{paint(start, start + word.length)}</span>);
    end = start + word.length;
  }
  parts.push(paint(end, text.length));
  return parts;
}

type Props = {
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  onFunctions?: (list: FunctionInfo[], source: string) => void;
  formatRef: MacroFormatter;
  onEntries: (entries: string[]) => void;
  addWatch: (expression: string) => void;
  diagnostics: HTMLElement | null;
  tables?: TableInfo[] | undefined;
  source: string;
  locked: boolean;
  onChange: (value: string) => void;
  breakpoints: number[] | undefined;
  pausedLine: number | undefined;
  onToggle: (line: number) => void;
};

const lineHeight = 21;
const padding = 12;

export function ScriptEditor({ inputRef, onFunctions, formatRef, onEntries, addWatch, diagnostics, tables, source, locked, onChange, breakpoints, pausedLine, onToggle }: Props) {
  const debug = debugMessages();
  const [watchMenu, setWatchMenu] = useState<{ expression: string; x: number; y: number } | null>(null);
  const local = useRef<HTMLTextAreaElement>(null);
  const input = inputRef ?? local;
  const overlay = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const hints = useMacroHints(formatRef, input, overlay, tables, source, locked || composing, onChange, onEntries, onFunctions);
  const [completeLabel, diagnosticsLabel, , formatLabel, foldLabel, expandLabel] = macroHintLabels();
  const [query, setQuery] = useState<string | null>(null);
  const [match, setMatch] = useState(-1);
  const parts = useMemo(() => highlight(source.replace(/\r\n?/g, "\n"), match, query?.length ?? 0, hints.braces, hints.issues),
    [source, query, match, hints.braces, hints.issues]);
  const [folded, setFolded] = useState(false);
  // 折りたたみは閲覧用。入力欄は全文を保持し、編集・検索・デバッグ時に展開する。
  const overview = useMemo(() => {
    if (!folded) return "";
    const text = source.replace(/\r\n?/g, "\n");
    let offset = 0;
    const pieces: string[] = [];
    for (const fold of hints.folds) {
      if (fold.start < offset) continue;
      pieces.push(text.slice(offset, fold.start), " … ");
      offset = fold.end;
    }
    return pieces.join("") + text.slice(offset);
  }, [source, folded, hints.folds]);
  useLayoutEffect(() => setFolded(false), [source, locked, pausedLine]);

  async function format() {
    const field = input.current;
    if (!field || !formatRef.current || locked || composing) return;
    const before = field.value;
    const result = (await formatRef.current()).replace(/\r\n?/g, "\n");
    if (!field.isConnected || field.readOnly || field.value !== before || result === before) return;
    const cursor = field.selectionStart;
    field.focus();
    replaceCode(field, 0, before.length, result);
    field.setSelectionRange(cursor, cursor);
    hints.dismiss();
  }
  function find() {
    setFolded(false);
    const field = input.current;
    if (!field) return;
    hints.dismiss();
    const selection = field.value.slice(field.selectionStart, field.selectionEnd);
    setQuery(selection && !selection.includes("\n") ? selection : query ?? "");
    setMatch(-1);
    field.closest(".modal-body")?.querySelector<HTMLInputElement>(".macro-find input")?.focus();
  }
  useLayoutEffect(() => { setMatch(-1); setQuery(null); }, [source, locked]);
  useLayoutEffect(() => {
    const field = input.current;
    const hit = overlay.current?.querySelector("mark");
    if (!field || !hit) return;
    field.scrollTop = hit.offsetTop - field.clientHeight / 2;
    field.scrollLeft = hit.offsetLeft - field.clientWidth / 2;
    syncScroll();
  }, [match]);

  const [view, setView] = useState({ top: 0, height: 0 });
  const lineCount = useMemo(() => source.split(/\r\n?|\n/).length, [source]);

  const [position, setPosition] = useState("1:1");
  function syncPosition() {
    const field = input.current;
    if (!field) return;
    const caret = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
    const before = field.value.slice(0, caret);
    setPosition(before.split("\n").length + ":" + (caret - before.lastIndexOf("\n")));
  }

  function syncScroll() {
    if (!overlay.current || !input.current) return;
    overlay.current.scrollTop = input.current.scrollTop;
    overlay.current.scrollLeft = input.current.scrollLeft;
    const top = input.current.scrollTop;
    const height = input.current.clientHeight;
    setView((old) => old.top === top && old.height === height ? old : { top, height });
  }
  useLayoutEffect(() => {
    const field = input.current;
    const layer = overlay.current;
    if (!field || !layer) return;
    const resize = () => {
      // OS によりスクロールバーが占める幅が異なる。文字を重ねるのは入力欄の内側だけ。
      layer.style.width = field.clientWidth + "px";
      layer.style.height = field.clientHeight + "px";
      syncScroll();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(field);
    resize();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const field = input.current;
    if (pausedLine && field) {
      const y = padding + (pausedLine - 1) * lineHeight;
      if (y < field.scrollTop || y + lineHeight > field.scrollTop + field.clientHeight) {
        field.scrollTop = y - Math.floor(field.clientHeight / 2);
      }
    }
    syncPosition();
    syncScroll();
  }, [source, composing, pausedLine]);

  // 空行の多いマクロでも、画面に見えている行のボタンだけを作る。
  const first = Math.max(1, Math.floor((view.top - padding) / lineHeight) + 1);
  const last = Math.min(lineCount, Math.ceil((view.top + view.height - padding) / lineHeight));
  const top = (line: number) => padding + (line - 1) * lineHeight - view.top;

  return (
    <>
    {query !== null && <MacroFind source={source} input={input} query={query} cursor={match} mark={setMatch}
      change={value => { setQuery(value); setMatch(-1); }} />}
    <div className={`script-editor numbered${composing ? " composing" : ""}`}>
        <div className="script-gutter" style={{ height: view.height }}>
          {Array.from({ length: last - first + 1 }, (_, i) => {
            const line = first + i;
            if (!breakpoints) return <span key={line} aria-hidden="true"
              style={{ top: top(line), lineHeight: lineHeight + "px" }}>{line}</span>;
            return (
              <button
                key={line}
                type="button"
                style={{ top: top(line), height: lineHeight }}
                data-testid={`breakpoint-${line}`}
                aria-label={debug.breakpoint(line)}
                title={debug.hint}
                aria-pressed={breakpoints.includes(line)}
                aria-current={pausedLine === line ? "step" : undefined}
                disabled={locked}
                onClick={() => onToggle(line)}
              >{line}</button>
            );
          })}
        </div>
      <textarea
        ref={input}
        wrap="off"
        style={{ lineHeight: lineHeight + "px", padding }}
        className="script-source"
        aria-label={msg.scripts.source}
        data-testid="script-source"
        data-autofocus
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        readOnly={locked}
        value={source}
        aria-autocomplete="list"
        data-local-escape={hints.menu ? "" : undefined}
        aria-controls={hints.menu ? "macro-completions" : undefined}
        aria-activedescendant={hints.menu ? "macro-option-" + hints.index : undefined}
        aria-keyshortcuts="Control+Space Control+M"
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyF") {
            event.preventDefault();
            find();
          } else hints.onKeyDown(event);
        }}
        onContextMenu={e => {
          if (!tables || composing) return;
          const field = e.currentTarget;
          const { selectionStart: start, selectionEnd: end, value } = field;
          const expression = start !== end ? value.slice(start, end).trim()
            : (value.slice(0, start).match(/[$_\p{ID_Continue}]+$/u)?.[0] ?? "") +
              (value.slice(start).match(/^[$_\p{ID_Continue}]+/u)?.[0] ?? "");
          if (!expression || expression.length > 512 || expression.includes("\n")) return;
          e.preventDefault();
          hints.dismiss();
          const box = field.parentElement!.getBoundingClientRect();
          setWatchMenu({ expression, x: e.clientX - box.left, y: e.clientY - box.top });
        }}
        onFocus={() => setFolded(false)}
        onSelect={syncPosition}
        onClick={hints.dismiss}
        onBlur={hints.dismiss}
        onChange={(e) => hints.edit(e.target)}
        onScroll={syncScroll}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {folded && <button className="script-folded" type="button" title={expandLabel}
        onClick={() => { setFolded(false); input.current?.focus(); }}>{overview}</button>}
      {watchMenu && <button autoFocus type="button" className="btn watch-context" aria-label={debug.addWatch}
        style={{ left: `clamp(0px, ${watchMenu.x}px, 100% - 224px)`, top: `clamp(0px, ${watchMenu.y}px, 100% - 34px)` }}
        onBlur={() => setWatchMenu(null)}
        onKeyDown={e => {
          if (e.key === "Escape") { e.stopPropagation(); input.current?.focus(); }
        }}
        onClick={() => {
          addWatch(watchMenu.expression);
          setWatchMenu(null);
          input.current?.focus();
        }}><MacroIcon kind="watch" />{debug.addWatch}</button>}
      {pausedLine && (
        <div className="script-stop" aria-hidden="true" style={{ height: view.height }}>
          <div style={{ top: top(pausedLine), height: lineHeight }} />
        </div>
      )}
      <div className="script-highlight" aria-hidden="true" ref={overlay} style={{ lineHeight: lineHeight + "px", padding }}>{parts}</div>
      {hints.menu && !locked && (
        <ul id="macro-completions" role="listbox" aria-label={completeLabel} className="macro-completions"
          style={{ left: `min(calc(var(--script-gutter) + ${hints.menu.x}px), 100% - min(260px, 85%))`,
            ...(hints.menu.y > view.height / 2 ? { bottom: view.height - hints.menu.y } : { top: hints.menu.y + lineHeight }) }}>
          {hints.menu.items.map((item, i) => (
            <li key={i} id={"macro-option-" + i} role="option" aria-selected={hints.index === i}
              ref={hints.index === i ? hints.option : undefined}
              onMouseDown={e => e.preventDefault()} onClick={() => hints.insert(item)}>{item.name}</li>
          ))}
        </ul>
      )}
    </div>
      <div className="macro-position">
        <button type="button" disabled={locked || composing} aria-label={completeLabel} title="Ctrl+Space"
          onMouseDown={e => e.preventDefault()} onClick={hints.complete}><MacroIcon kind="complete" size={14} />{completeLabel} <kbd>Ctrl+Space</kbd></button>
        <button type="button" onClick={find} aria-label={msg.find.placeholder} title={msg.find.placeholder}><SearchIcon size={14}/>{msg.find.placeholder}</button>
        <button type="button" disabled={locked || composing} onClick={() => void format()}>
          <MacroIcon kind="code" size={14} />{formatLabel}</button>
        <button type="button" disabled={!hints.folds.length || locked || composing}
          onClick={() => { hints.dismiss(); setFolded(!folded); }}>
          <MacroIcon kind="stack" size={14} />{folded ? expandLabel : foldLabel}</button>
        {!folded && hints.signature && <code data-testid="script-signature" title={hints.signature}>{hints.signature}</code>}
        <span data-testid="macro-position">{position}</span>
      </div>
    {diagnostics && createPortal(<>
      <strong><MacroIcon kind="issue" />{diagnosticsLabel}</strong>
      {!locked && (hints.warning || hints.issues.length > 0) && (
        <div className="macro-diagnostics" aria-label={diagnosticsLabel} data-testid="macro-diagnostics">
          {hints.warning}
          {hints.issues.map((issue, i) => (
            <button key={i} type="button" onClick={() => {
              const field = input.current;
              if (!field) return;
              field.focus();
              field.setSelectionRange(issue.start, issue.start + issue.length);
              field.scrollTop = padding + (issue.line - 1) * lineHeight - field.clientHeight / 2;
            }}><MacroIcon kind="issue" size={14} /> {issue.line}:{issue.column} {issue.message}</button>
          ))}
        </div>
      )}
    </>, diagnostics)}
    </>
  );
}
