import type { TableInfo } from "../../shared/protocol";
import { macroHintLabels } from "../../shared/i18n/macroHints";
import { useMacroHints } from "./useMacroHints";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { debugMessages } from "../../shared/i18n/debug";

// 編集途中でも色を付けられるよう、コンパイラを読み込まずにコメントや文字列を先に拾う。
const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\r\n])*"?|'(?:\\[\s\S]|[^'\\\r\n])*'?|`(?:\\[\s\S]|[^`\\])*`?|[\p{ID_Start}_$][\p{ID_Continue}$]*|0[xX][\da-fA-F_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d+)(?:[eE][+-]?\d+)?/gu;
const keywords = new Set("as async await break case catch class const continue default do else export extends finally for from function if import in instanceof interface let new of return switch this throw try type typeof var while".split(" "));
const types = new Set("any boolean number string null undefined void true false unknown never Book Table Array Math console".split(" "));

function highlight(text: string) {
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
    if (start > end) parts.push(text.slice(end, start));
    parts.push(<span key={start} className={`script-${kind}`}>{word}</span>);
    end = start + word.length;
  }
  parts.push(text.slice(end));
  return parts;
}

type Props = {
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

export function ScriptEditor({ tables, source, locked, onChange, breakpoints, pausedLine, onToggle }: Props) {
  const debug = debugMessages();
  const input = useRef<HTMLTextAreaElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const hints = useMacroHints(input, overlay, tables, source, locked || composing, onChange);
  const [completeLabel, diagnosticsLabel] = macroHintLabels();
  const parts = useMemo(() => highlight(source), [source]);

  const [view, setView] = useState({ top: 0, height: 0 });
  const numbered = breakpoints !== undefined;
  const lineCount = useMemo(() => numbered ? source.split(/\r\n?|\n/).length : 0, [source, numbered]);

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
    syncScroll();
  }, [source, composing, pausedLine]);

  // 空行の多いマクロでも、画面に見えている行のボタンだけを作る。
  const first = Math.max(1, Math.floor((view.top - padding) / lineHeight) + 1);
  const last = Math.min(lineCount, Math.ceil((view.top + view.height - padding) / lineHeight));
  const top = (line: number) => padding + (line - 1) * lineHeight - view.top;

  return (
    <>
    <div className={`script-editor${composing ? " composing" : ""}${numbered ? " numbered" : ""}`}>
      {breakpoints && (
        <div className="script-gutter" style={{ height: view.height }}>
          {Array.from({ length: last - first + 1 }, (_, i) => {
            const line = first + i;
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
      )}
      <textarea
        ref={input}
        wrap={numbered ? "off" : "soft"}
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
        aria-autocomplete={tables ? "list" : undefined}
        aria-controls={hints.menu ? "macro-completions" : undefined}
        aria-activedescendant={hints.menu ? "macro-option-" + hints.index : undefined}
        aria-keyshortcuts={tables ? "Control+Space" : undefined}
        onKeyDown={hints.onKeyDown}
        onClick={hints.dismiss}
        onBlur={hints.dismiss}
        onChange={(e) => hints.edit(e.target)}
        onScroll={syncScroll}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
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
          }}>{issue.line}:{issue.column} {issue.message}</button>
        ))}
      </div>
    )}
    </>
  );
}
