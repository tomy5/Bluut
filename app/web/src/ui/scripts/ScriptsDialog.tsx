import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { msg } from "../../shared/i18n";
import type { RecoveryDraft } from "../../shared/recovery";
import type { BookScripts, MacroPause, MacroResume, MacroRunMode, MacroTarget, TableInfo } from "../../shared/protocol";
import { message } from "../appText";
import { Modal } from "../components/Modal";
import { MacroWatch } from "./MacroWatch";
import { MacroWindow } from "./MacroWindow";
import { TrashIcon, PlusIcon, MacroIcon, UndoIcon, SaveIcon, CloseIcon } from "../components/icons";
import { MacroLibrary } from "./MacroLibrary";
import type { FunctionInfo } from "../../shared/functionInfo";
import { FunctionExplorer } from "./FunctionExplorer";
import { FunctionTrialPanel } from "./FunctionTrialPanel";
import { ScriptEditor } from "./ScriptEditor";

const FUNCTION_TEMPLATE = `function TAX(amount: number): number {
  if (amount <= 0) return 0;
  return Math.floor(amount * 0.1);
}`;
const MACRO_TEMPLATE = `function main(book: Book): void {
  for (const name of book.tableNames) {
    console.log(summary(name, book.table(name).rowCount));
  }
}

function summary(name: string, rows: number): string {
  return name + ": " + rows;
}`;

function nextModuleName(modules: BookScripts["macros"]): string {
  const names = new Set(modules.map(item => item.name.toLowerCase()));
  let n = 1;
  while (names.has("module" + n)) n++;
  return "Module" + n;
}

type Props = {
  initialDraft?: RecoveryDraft | undefined;
  onDraft?: (value: RecoveryDraft | undefined) => void;
  offline?: boolean;
  prepare?: () => Promise<void>;
  onBusy?: (busy: boolean) => void;
  scripts: BookScripts | undefined;
  onApply: (scripts: BookScripts, expectedMacros?: BookScripts["macros"]) => Promise<void>;
  onRun: (target: MacroTarget, breakpoints: number[], pause: (state: MacroPause) => Promise<MacroResume>, step: boolean, mode: MacroRunMode, expectedMacros?: BookScripts["macros"]) => Promise<{ log: string; error?: string }>;
  onClose: () => void;
} & (
  | { mode: "functions"; tables: TableInfo[]; windowState?: never }
  | { mode: "macros"; tables: TableInfo[]; windowState: { minimized: boolean; minimize: () => void; restore: () => void } }
);

export type ScriptActions = Pick<Props, "onApply" | "onRun">;

type Prompt = "run" | "remove" | "discard" | "revert";

export function ScriptsDialog({ initialDraft, onDraft, windowState, tables, mode, prepare, onBusy, offline = false, scripts = { functions: "", macros: [] }, onApply, onRun, onClose }: Props) {
  const t = msg.scripts;
  const debug = msg.debug;
  const macro = mode === "macros";
  const minimized = !!windowState?.minimized;
  // -1 は新規。保存済みのマクロは名前を変更しても同じ位置で更新する。
  const recovered = macro ? initialDraft : undefined;
  const [index, setIndex] = useState(() => {
    if (recovered) return scripts.macros[recovered.index] ? recovered.index : -1;
    return macro && scripts.macros.length ? 0 : -1;
  });
  const current = scripts.macros[index];
  const saved = macro ? current?.source : scripts.functions;
  const initial = saved || (macro ? MACRO_TEMPLATE : FUNCTION_TEMPLATE);
  const [entries, setEntries] = useState<string[]>([]);
  const [selectedEntry, setSelectedEntry] = useState("");
  // 選択した関数を削除・改名したときに別の関数を黙って実行しない。
  const missingEntry = entries.length > 0 && !!selectedEntry && !entries.includes(selectedEntry);
  // 編集直後は候補の解析を待たず、選択欄がなければ実行側が最新コードから入口を決める。
  const entry = entries.length > 1 ? selectedEntry || entries[0] : undefined;
  const [source, setSource] = useState(recovered?.source ?? initial);
  const code = macro ? "" : source.replace(/\r\n?/g, "\n");
  const input = useRef<HTMLTextAreaElement>(null);
  const [analysis, setAnalysis] = useState<{ functions: FunctionInfo[]; code: string }>();
  const analyze = useCallback((functions: FunctionInfo[], code: string) => setAnalysis({ functions, code }), []);
  const [selected, setSelected] = useState("");
  const functions = analysis?.functions ?? [];
  const ready = analysis?.code === code;
  const nameInput = useRef<HTMLInputElement>(null);
  const initialName = current?.name ?? (macro ? nextModuleName(scripts.macros) : "");
  const [editedName, setEditedName] = useState<string | null>(recovered?.name ?? null);
  const name = editedName ?? initialName;
  const [error, setError] = useState("");
  const [output, setOutput] = useState("");
  const [log, setLog] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [breakpoints, setBreakpoints] = useState<number[]>([]);
  const [paused, setPaused] = useState<MacroPause | null>(null);
  const [diagnostics, setDiagnostics] = useState<HTMLElement | null>(null);
  const [library, setLibrary] = useState(false);
  const [expressions, setExpressions] = useState<string[]>([]);
  const [previous, setPrevious] = useState<MacroPause | null>(null);
  const lastPause = useRef<MacroPause | null>(null);
  const [running, setRunning] = useState<MacroRunMode>("test");
  const waiting = useRef<((resume: MacroResume) => void) | null>(null);
  const closing = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const formatRef = useRef<(() => Promise<string>) | null>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const dirty = source !== initial || name !== initialName;
  const locked = pending || !!prompt || offline || library;
  const draft = !current || dirty;
  const canRun = macro && !minimized && !locked && !missingEntry && !!source.trim();

  // 閉じる前に異常終了しても復旧できるよう、未反映の編集だけを渡す。
  // 単なるアンマウントは、利用者が破棄を選んだことにはならない。
  const hadDraft = useRef(!!recovered);
  const reportDraft = useEffectEvent(() => onDraft?.(dirty ? { index, name, source } : undefined));
  useEffect(() => {
    if (macro && !offline && (dirty || hadDraft.current)) reportDraft();
    hadDraft.current = dirty;
  }, [macro, offline, dirty, index, name, source]);

  function requestRun(key: string) {
    if (waiting.current) answer(key === "F10" ? "over" : key === "F11" ? "into" : true);
    else if (canRun) void submit("test", key !== "F5");
  }

  function pause(state: MacroPause): Promise<MacroResume> {
    return new Promise((resolve) => {
      waiting.current = resolve;
      setLog(state.log);
      setPrevious(lastPause.current);
      lastPause.current = state;
      setPaused(state);
    });
  }

  function answer(resume: MacroResume) {
    waiting.current?.(resume);
    waiting.current = null;
    setPaused(null);
  }

  useEffect(() => () => { waiting.current?.(false); }, []);

  // キー操作でも直前の編集とブレークポイントを使う。
  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    if (dirty && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === "KeyS" &&
        e.target instanceof Element && e.target.closest(".macro-panel")) {
      e.preventDefault();
      if (!locked) setError(debug.applyFirst);
      return;
    }
    if (!["F5", "F10", "F11"].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey || (e.shiftKey && e.key === "F10")) return;
    if (document.querySelector("[role=dialog]")) return;
    e.preventDefault();
    if (e.repeat || e.isComposing) return;
    if (!waiting.current && !document.activeElement?.closest(".macro-panel") && document.activeElement !== document.body) return;
    if (e.shiftKey) {
      if (waiting.current) answer(e.key === "F11" ? "out" : false);
    } else requestRun(e.key);
  });
  useEffect(() => {
    if (!macro || minimized) return;
    const onKey = (e: KeyboardEvent) => handleKey(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [macro, minimized]);

  const clearing = !macro && !!saved && !source.trim();
  const canApply = !offline && (clearing || (!!source.trim() && (!saved || dirty) && (!macro || !!name.trim())));

  useEffect(() => {
    if (!dirty && !pending) return;
    const protect = (e: BeforeUnloadEvent) => {
      if (closing.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, pending]);

  useEffect(() => {
    if (prompt) cancel.current?.focus();
    feedback.current?.scrollIntoView({ block: "nearest" });
  }, [prompt, error, output, paused]);

  function discard() {
    closing.current = true;
    if (macro) onDraft?.(undefined);
    onClose();
  }

  useEffect(() => {
    if (offline) {
      answer(false);
      setLibrary(false);
      setPrompt(null);
    }
  }, [offline]);

  function close() {
    if (pending) return;
    if (prompt) setPrompt(null);
    else if (dirty) setPrompt("discard");
    else onClose();
  }

  function clearFeedback() {
    setError("");
    setOutput("");
  }

  function select(next: number) {
    const item = scripts.macros[next];
    setLog(null);
    setBreakpoints([]);
    setIndex(next);
    setSelectedEntry("");
    if ((item?.source ?? MACRO_TEMPLATE) !== source) setEntries([]);
    setEditedName(null);
    setSource(item?.source ?? MACRO_TEMPLATE);
    clearFeedback();
  }

  async function formatSource() {
    return formatRef.current ? formatRef.current() : source;
  }

  async function submit(action: "apply" | "remove" | "run" | "test", step = false) {
    if (pending) return;
    setPrompt(null);
    clearFeedback();
    setPending(true);
    try {
      if (macro) {
        await prepare?.();
        onBusy?.(true);
      }
      if (action === "run" || action === "test") {
        if (offline || (action === "run" && prompt !== "run") || !source.trim()) return;
        const mode = action === "test" ? "test" : "workbook";
        setRunning(mode);
        lastPause.current = null;
        setPrevious(null);
        setLog(null);
        const target: MacroTarget = draft ? { source } : { name: current.name };
        if (entry) target.entry = entry;
        const result = await onRun(target, breakpoints, pause, step, mode, scripts.macros);
        setLog(result.log);
        if (result.error) setError(result.error);
        else setOutput(mode === "test" ? t.done + " " + debug.unchanged : t.done);
        return;
      }
      const remove = action === "remove";
      if (!macro) {
        const functions = remove ? "" : await formatSource();
        await onApply({ ...scripts, functions });
        setSource(functions || FUNCTION_TEMPLATE);
      } else {
        const macros = [...scripts.macros];
        const target = index === -1 ? macros.length : index;
        const nextName = name.trim();
        if (remove) macros.splice(target, 1);
        else macros[target] = { name: nextName, source: await formatSource() };
        await onApply({ ...scripts, macros }, scripts.macros);
        if (remove) select(-1);
        else {
          setSource(macros[target]!.source);
          setIndex(target);
          setEditedName(null);
        }
      }
      setOutput(remove ? t.removed : t.applied);
    } catch (e) {
      setError(message(e));
    } finally {
      lastPause.current = null;
      setPrevious(null);
      if (waiting.current) answer(false);
      onBusy?.(false);
      setPending(false);
    }
  }

  function confirm() {
    if (prompt === "revert") {
      setPrompt(null);
      select(index);
    } else if (prompt === "discard") discard();
    else if (prompt) void submit(prompt);
  }

  const promptLabel = prompt === "revert" ? debug.drop : prompt === "run" ? t.confirmRun : prompt === "remove" ? t.confirmRemove : t.discard;
  const bottom = macro && (
    <div className="macro-results" role="status">
      {!prompt && (paused ? <strong>{running === "test" ? t.run : debug.runBook} · {debug.paused(paused.line)}</strong> : pending ? t.pending : output)}
      <div className="macro-debug">
        <section className="macro-console" data-testid="macro-console" aria-label={debug.console}>
          <header><strong><MacroIcon kind="console" />{debug.console}</strong>
            <button className="btn" disabled={!log || pending} aria-label={debug.clearLog} title={debug.clearLog} onClick={() => setLog(null)}><MacroIcon kind="clearLog" size={16} /></button>
          </header>
          <div>{log || debug.noLog}</div>
        </section>
        {!paused && <section className="macro-problems" ref={setDiagnostics} />}
        {!!paused?.stack?.length && <section className="macro-stack" aria-label={debug.stack}>
          <strong><MacroIcon kind="stack" />{debug.stack}</strong>
          <ol>{paused.stack.map((frame, i) => <li key={i}><span>{frame.name}</span><span>{frame.line}</span></li>)}</ol>
        </section>}
      </div>
    </div>
  );
  const footer = prompt ? (
        <>
          <button ref={cancel} className="btn" onClick={() => setPrompt(null)}><CloseIcon />{msg.common.cancel}</button>
          <button className="btn primary danger" onClick={confirm}>{prompt === "run" ? <MacroIcon kind="run" /> : prompt === "remove" ? <TrashIcon /> : <UndoIcon />}{promptLabel}</button>
        </>
      ) : macro ? null : (
        <>
          {saved && <button className="btn danger-outline modal-left" disabled={offline || pending || dirty} onClick={() => setPrompt("remove")}>{msg.functionTrial.removeAll}</button>}
          <button className="btn" disabled={pending} onClick={close}>{msg.common.close}</button>
          <button className="btn primary" disabled={pending || !canApply} onClick={() => clearing ? setPrompt("remove") : void submit("apply")}>{t.apply}</button>
        </>
      );
  const runLabel = paused ? debug.resume : t.run;
  const toolbar = (
    <div className="macro-tools">
      <button className="btn primary" aria-label={runLabel} aria-keyshortcuts="F5" title={runLabel + " (F5)"}
        disabled={!paused && !canRun} onClick={() => paused ? answer(true) : requestRun("F5")}>
        <MacroIcon kind="run" /><span>{runLabel}</span><kbd>F5</kbd>
      </button>
      <button className="btn macro-stop" aria-label={debug.stop} aria-keyshortcuts="Shift+F5" title={debug.stop + " (Shift+F5)"}
        disabled={!paused} onClick={() => answer(false)}><MacroIcon kind="stop" /></button>
      <button className="btn" aria-label={debug.over} aria-keyshortcuts="F10" title={debug.over + " (F10)"}
        disabled={!paused && !canRun} onClick={() => requestRun("F10")}><MacroIcon kind="over" size={18} /><kbd>F10</kbd></button>
      <button className="btn" aria-label={debug.into} aria-keyshortcuts="F11" title={debug.into + " (F11)"}
        disabled={!paused && !canRun} onClick={() => requestRun("F11")}><MacroIcon kind="into" size={18} /><kbd>F11</kbd></button>
      <button className="btn" aria-label={debug.out} aria-keyshortcuts="Shift+F11" title={debug.out + " (Shift+F11)"}
        disabled={!paused} onClick={() => answer("out")}><MacroIcon kind="out" size={18} /><kbd>⇧F11</kbd></button>
      <button className="btn" disabled={locked || !breakpoints.length} aria-label={debug.clearPoints}
        title={debug.clearPoints} onClick={() => setBreakpoints([])}><MacroIcon kind="clear" /></button>
      <button className="btn macro-run-book" aria-label={debug.runBook} title={debug.runBook}
        disabled={!canRun} onClick={() => setPrompt("run")}><MacroIcon kind="book" /><span>{debug.runBook}</span></button>
      <button className="btn macro-revert" disabled={locked || !dirty} title={debug.revert} aria-label={debug.revert}
        onClick={() => setPrompt("revert")}><UndoIcon /></button>
      <button className="btn" disabled={locked || !saved || dirty} title={t.remove} aria-label={t.remove}
        onClick={() => setPrompt("remove")}><TrashIcon /></button>
      <button className="btn macro-apply" title={t.apply + " · " + t.saveFormat} aria-label={t.apply}
        disabled={locked || !canApply} onClick={() => void submit("apply")}><SaveIcon /><span>{t.apply}</span></button>
    </div>
  );
  const explorer = (
    <>
      <aside className="macro-explorer" aria-label={t.choose}>
        <div className="sidebar-heading">
          <h2><MacroIcon kind="code" />{t.moduleHeading}</h2>
          <button className="btn icon" title={t.create} aria-label={t.create} disabled={locked || dirty}
            onClick={() => { select(-1); nameInput.current?.focus(); }}>
            <PlusIcon size={14} />
          </button>
        </div>
        <div className="macro-list">
          {scripts.macros.map((m, i) => (
            <button key={m.name} className={index === i ? "macro-item active" : "macro-item"}
              title={m.name} disabled={locked || dirty} aria-current={index === i || undefined} onClick={() => select(i)}>
              <span>{m.name}</span>
            </button>
          ))}
        </div>
      </aside>
      <MacroWatch paused={paused} previous={previous} expressions={expressions} update={setExpressions} />
    </>
  );
  const body = (<>
      {macro && <div className="macro-file">
        <select className="module-select" aria-label={t.choose} value={index} disabled={locked || dirty} onChange={e => select(Number(e.target.value))}>
          <option value={-1}>{t.create}</option>
          {scripts.macros.map((m, i) => <option key={m.name} value={i}>{m.name}</option>)}
        </select>
        <label>
          <MacroIcon kind="code" />
          <input ref={nameInput} data-testid="macro-name" aria-label={t.name} placeholder={t.name} value={name} readOnly={locked}
            onChange={e => { setEditedName(e.target.value); clearFeedback(); }} />
        </label>
        {(entries.length > 1 || missingEntry) && <select className="macro-entry" aria-label={t.runEntry}
          title={t.runEntry} value={missingEntry ? "" : entry} disabled={locked}
          onChange={e => { setSelectedEntry(e.target.value); clearFeedback(); setLog(null); }}>
          {missingEntry && <option value="" disabled>{t.runEntry}</option>}
          {entries.map(fn => <option key={fn} value={fn}>{fn}</option>)}
        </select>}
        <button className="btn" aria-label={debug.library} title={debug.library} disabled={locked} onClick={() => setLibrary(true)}>
          <MacroIcon kind="library" /><span>{debug.library}</span>
        </button>
      </div>}
      {macro && offline && <span role="alert" className="field-error">{debug.offline}</span>}
      <ScriptEditor
        formatRef={formatRef}
        onEntries={setEntries}
        addWatch={expression => setExpressions(items => items.includes(expression) ? items : [expression, ...items])}
        diagnostics={diagnostics}
        tables={macro ? tables : undefined}
        inputRef={input}
        onFunctions={analyze}
        source={source}
        locked={locked}
        breakpoints={macro ? breakpoints : undefined}
        pausedLine={paused?.line}
        onToggle={(line) => setBreakpoints((lines) =>
          lines.includes(line) ? lines.filter((n) => n !== line) : [...lines, line].sort((a, b) => a - b)
        )}
        onChange={(value) => {
          setSource(value);
          if (breakpoints.length) {
            const count = value.split("\n").length;
            setBreakpoints((lines) => lines.filter((line) => line <= count));
          }
          clearFeedback();
        }}
      />
      {!macro && <section className="macro-problems function-problems" ref={setDiagnostics} />}
      {!macro && <FunctionTrialPanel input={input} functions={functions} source={code} locked={locked}
        ready={ready} selected={selected} setSelected={setSelected} />}
      {!macro && output && !prompt && <div ref={feedback} role="status">{output}</div>}
      {prompt && <div ref={feedback} role="alert" className="script-confirm">
        {prompt === "run" ? t.runWarning([name.trim() || t.create, entry].filter(Boolean).join(" · "), draft) : prompt === "remove" ? (macro ? t.removeMacro(name) : t.removeFunctions) : t.discardWarning}
      </div>}
      {!macro && pending && <div role="status">{t.pending}</div>}
      {error && !prompt && <div ref={feedback} role="alert" className="script-output field-error">{error}</div>}
  </>);
  if (!macro) return <Modal wide title={t.functions} onClose={close} footer={footer}>
    <p className="modal-lead">{t.functionHint}</p>
    <div className="function-workspace">
      <FunctionExplorer source={code} functions={functions} tables={tables} input={input}
        locked={locked || !ready} selected={selected} setSelected={setSelected}
        change={value => { setSource(value); clearFeedback(); }} />
      <div className="function-code">{body}</div>
    </div>
    <p className="modal-note">{t.saveFormat}</p>
  </Modal>;
  return (<>
    <MacroWindow title={t.macros} onClose={close} footer={footer} bottom={bottom} toolbar={toolbar} explorer={explorer}
      busy={pending} confirming={!!prompt} dirty={dirty} name={name} {...windowState}>
      {body}
    </MacroWindow>
    {library && <MacroLibrary name={name} source={source} dirty={dirty} format={formatSource} onSaved={setSource}
      onClose={() => setLibrary(false)}
      onLoad={item => {
        select(-1);
        if (!scripts.macros.some(m => m.name === item.name)) setEditedName(item.name);
        setSource(item.source);
        setLibrary(false);
      }} />}
  </>);
}
