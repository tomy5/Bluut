import { type ComponentProps, useEffect, useRef, useState } from "react";
import { msg } from "../../shared/i18n";
import { debugMessages } from "../../shared/i18n/debug";
import type { BookScripts, MacroPause, MacroTarget } from "../../shared/protocol";
import { message } from "../appText";
import { Modal } from "../components/Modal";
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

type Props = {
  offline?: boolean;
  prepare?: () => Promise<void>;
  onBusy?: (busy: boolean) => void;
  mode: "functions" | "macros";
  scripts: BookScripts | undefined;
  onApply: (scripts: BookScripts, expectedMacros?: BookScripts["macros"]) => Promise<void>;
  onRun: (target: MacroTarget, breakpoints: number[], pause: (state: MacroPause) => Promise<boolean>, expectedMacros?: BookScripts["macros"]) => Promise<{ log: string; error?: string }>;
  onClose: () => void;
};

export type ScriptActions = Pick<Props, "onApply" | "onRun">;

type Prompt = "run" | "remove" | "discard";

function MacroPanel({ title, children, footer, onClose }: ComponentProps<typeof Modal>) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.querySelector("textarea")?.focus(); }, []);
  return (
    <section ref={panel} className="macro-panel" aria-label={title}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onClose();
        }
      }}>
      <h2 className="modal-title">{title}</h2>
      <div className="modal-body">{children}</div>
      <div className="modal-footer">{footer}</div>
    </section>
  );
}

export function ScriptsDialog({ mode, prepare, onBusy, offline = false, scripts = { functions: "", macros: [] }, onApply, onRun, onClose }: Props) {
  const t = msg.scripts;
  const debug = debugMessages();
  const macro = mode === "macros";
  const Frame = macro ? MacroPanel : Modal;
  // -1 は新規。保存済みのマクロは名前を変更しても同じ位置で更新する。
  const [index, setIndex] = useState(macro && scripts.macros.length ? 0 : -1);
  const current = scripts.macros[index];
  const saved = macro ? current?.source : scripts.functions;
  const initial = saved || (macro ? MACRO_TEMPLATE : FUNCTION_TEMPLATE);
  const [source, setSource] = useState(initial);
  const [name, setName] = useState(current?.name ?? "");
  const [error, setError] = useState("");
  const [output, setOutput] = useState("");
  const [log, setLog] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [breakpoints, setBreakpoints] = useState<number[]>([]);
  const [paused, setPaused] = useState<MacroPause | null>(null);
  const waiting = useRef<((resume: boolean) => void) | null>(null);
  const closing = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const dirty = source !== initial || name !== (current?.name ?? "");
  const locked = pending || !!prompt || offline;
  const draft = !current || dirty;
  const canRun = macro && !locked && !!source.trim();

  function pause(state: MacroPause): Promise<boolean> {
    return new Promise((resolve) => {
      waiting.current = resolve;
      setLog(state.log);
      setPaused(state);
    });
  }

  function answer(resume: boolean) {
    waiting.current?.(resume);
    waiting.current = null;
    setPaused(null);
  }

  useEffect(() => () => { waiting.current?.(false); }, []);

  useEffect(() => {
    if (!macro) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F5" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      if (e.repeat || e.isComposing) return;
      if (waiting.current) answer(true);
      else if (canRun) setPrompt("run");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [macro, canRun]);

  const canApply = !offline && !!source.trim() && (!saved || dirty) && (!macro || !!name.trim());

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
    onClose();
  }

  useEffect(() => {
    if (offline) {
      answer(false);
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
    setLog(null);
  }

  function select(next: number) {
    const item = scripts.macros[next];
    setBreakpoints([]);
    setIndex(next);
    setName(item?.name ?? "");
    setSource(item?.source ?? MACRO_TEMPLATE);
    clearFeedback();
  }

  async function submit(action: "apply" | "remove" | "run") {
    if (pending) return;
    setPrompt(null);
    clearFeedback();
    setPending(true);
    try {
      if (macro) {
        await prepare?.();
        onBusy?.(true);
      }
      if (action === "run") {
        if (offline || prompt !== "run" || !source.trim()) return;
        const result = await onRun(draft ? { source } : { name: current.name }, breakpoints, pause, scripts.macros);
        setLog(result.log);
        if (result.error) setError(result.error);
        else setOutput(t.done);
        return;
      }
      const remove = action === "remove";
      if (!macro) {
        await onApply({ ...scripts, functions: remove ? "" : source });
        if (remove) setSource(FUNCTION_TEMPLATE);
      } else {
        const macros = [...scripts.macros];
        const target = index === -1 ? macros.length : index;
        const nextName = name.trim();
        if (remove) macros.splice(target, 1);
        else macros[target] = { name: nextName, source };
        await onApply({ ...scripts, macros }, scripts.macros);
        if (remove) select(-1);
        else {
          setIndex(target);
          setName(nextName);
        }
      }
      setOutput(remove ? t.removed : t.applied);
    } catch (e) {
      setError(message(e));
    } finally {
      if (waiting.current) answer(false);
      onBusy?.(false);
      setPending(false);
    }
  }

  const promptLabel = prompt === "run" ? t.confirmRun : prompt === "remove" ? t.confirmRemove : t.discard;
  return (
    <Frame
      wide
      title={macro ? t.macros : t.functions}
      onClose={close}
      footer={paused ? null : prompt ? (
        <>
          <button ref={cancel} className="btn" onClick={() => setPrompt(null)}>{msg.common.cancel}</button>
          <button className="btn primary danger" onClick={() => prompt === "discard" ? discard() : void submit(prompt)}>{promptLabel}</button>
        </>
      ) : (
        <>
          {saved && <button className="btn danger-outline modal-left" disabled={offline || pending || dirty} onClick={() => setPrompt("remove")}>{t.remove}</button>}
          <button className="btn" disabled={pending} onClick={close}>{msg.common.close}</button>
          <button className="btn primary" disabled={pending || !canApply} onClick={() => void submit("apply")}>{t.apply}</button>
        </>
      )}
    >
      <p className="modal-lead">{macro ? t.macroHint : t.functionHint}</p>
      {macro && (
        <div className="script-fields">
          <label className="field">
            <span>{t.choose}</span>
            <select value={index} disabled={locked || dirty} onChange={(e) => select(Number(e.target.value))}>
              <option value={-1}>{t.create}</option>
              {scripts.macros.map((m, i) => <option key={m.name} value={i}>{m.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t.name}</span>
            <input data-testid="macro-name" value={name} readOnly={locked} onChange={(e) => { setName(e.target.value); clearFeedback(); }} />
          </label>
        </div>
      )}
      {macro && <div className="macro-tools">
        {paused ? (
          <>
            <button className="btn primary" aria-keyshortcuts="F5" onClick={() => answer(true)}>{debug.resume} <kbd aria-hidden="true">F5</kbd></button>
            <button className="btn danger-outline" onClick={() => answer(false)}>{debug.stop}</button>
          </>
        ) : (
          <button className="btn primary" aria-keyshortcuts="F5" title={t.run + " (F5)"} disabled={!canRun} onClick={() => setPrompt("run")}>
            <span aria-hidden="true">▶</span> {t.run} <kbd aria-hidden="true">F5</kbd>
          </button>
        )}
        {offline ? <span role="alert" className="field-error">{debug.offline}</span> : <span className="modal-note">{debug.hint}</span>}
      </div>}
      <ScriptEditor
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
      {!paused && <p className="modal-note">{t.saveFormat}</p>}
      {(paused || output || (error && log !== null)) && !prompt && (
        <div ref={error ? undefined : feedback} role="status">
          {paused ? <strong>{debug.paused(paused.line)}</strong> : output}
          {log !== null && (
            <div className="macro-debug">
              {paused && (
                <section className="macro-watch" data-testid="macro-watch" aria-label={debug.watch}>
                  <strong>{debug.watch}</strong>
                  {paused.variables.length ? (
                    <dl>
                      {paused.variables.map(({ name, value }) => (
                        <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
                      ))}
                    </dl>
                  ) : <div>{debug.empty}</div>}
                </section>
              )}
              <section className="macro-console" data-testid="macro-console" aria-label={debug.console}>
                <strong>{debug.console}</strong>
                <div>{log || debug.noLog}</div>
              </section>
            </div>
          )}
        </div>
      )}
      {prompt && <div ref={feedback} role="alert" className="script-confirm">
        {prompt === "run" ? t.runWarning(name.trim() || t.create, draft) : prompt === "remove" ? (macro ? t.removeMacro(name) : t.removeFunctions) : t.discardWarning}
      </div>}
      {pending && !paused && <div role="status">{t.pending}</div>}
      {error && !prompt && <div ref={feedback} role="alert" className="script-output field-error">{error}</div>}
    </Frame>
  );
}
