import { useEffect, useMemo, useState, type RefObject } from "react";
import { msg } from "../../shared/i18n";
import { explorerLabels } from "../../shared/i18n/functionExplorer";
import { debugMessages } from "../../shared/i18n/debug";
import { functionErrors } from "../../shared/i18n/custom";
import { formulaFunctions } from "../../shared/formula/formulaComplete";
import { validFunctionName, type FunctionInfo } from "../../shared/functionInfo";
import type { TableInfo } from "../../shared/protocol";
import { CustomFunctionsIcon, PlusIcon, MacroIcon, TrashIcon, SaveIcon, OpenIcon, CloseIcon } from "../components/icons";
import { functionBundle, mergeDefinitions, readFunctions, renameFunction, storeFunction, usesFunction, type LibraryEntry } from "./functionLibrary";
import "../styles/functionExplorer.css";

type Props = {
  selected: string;
  setSelected: (name: string) => void;
  source: string;
  functions: readonly FunctionInfo[];
  tables: readonly TableInfo[];
  input: RefObject<HTMLTextAreaElement | null>;
  locked: boolean;
  change: (value: string) => void;
};

type Action = { kind: "delete"; target: FunctionInfo } |
  { kind: "overwrite" | "forget"; target: LibraryEntry };

export function FunctionExplorer({ selected, setSelected, source, functions, tables, input, locked, change }: Props) {
  const [title, add, uses, conflict, remove, overwrite, forget, empty] = explorerLabels();
  const t = debugMessages();
  const [entries, setEntries] = useState(readFunctions);
  const [name, setName] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const current = functions.find(f => f.name === selected) ?? functions[0];
  const ready = !locked && (!!functions.length || !source.trim());

  useEffect(() => {
    setAction(null);
    setName(null);
    setError("");
  }, [source, selected]);

  const currentName = current?.name;
  const locations = useMemo(() => {
    const found: string[] = [];
    if (currentName) for (const table of tables) for (const column of table.columns) {
      const path = table.name + " [" + column.name + "]";
      if (usesFunction(column.formula, currentName)) found.push(path);
      if (usesFunction(column.summaryFormula, currentName)) found.push(path + " · " + msg.grid.summaryRow);
    }
    return found;
  }, [currentName, tables]);
  const callers = current ? functions.filter(f => f.calls.includes(current.name)).map(f => f.name + "()") : [];
  const used = [...locations, ...callers];

  function jump(fn: string, offset: number, text = source) {
    setSelected(fn);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      const before = text.slice(0, offset).replace(/\r\n?/g, "\n");
      el.setSelectionRange(before.length, before.length + fn.length);
      el.scrollTop = (before.split("\n").length - 1) * parseFloat(getComputedStyle(el).lineHeight);
    });
  }

  function write(next: string) {
    if (locked) return false;
    if (next.length > 32768) {
      setError(functionErrors().limit);
      return false;
    }
    change(next);
    setError("");
    setName(null);
    setAction(null);
    return true;
  }

  function create() {
    let n = 1;
    while (functions.some(f => f.name === "FUNC" + n)) n++;
    const fn = "FUNC" + n;
    const start = (source ? source + "\n\n" : "") + "function ";
    const next = start + fn + "(value: number): number {\n  return value;\n}";
    if (write(next)) jump(fn, start.length, next);
  }

  function rename() {
    if (!current || name === null || !ready || locations.length) return;
    const fn = name.trim().toUpperCase();
    if (!validFunctionName(name.trim(), formulaFunctions().map(f => f.name)) || functions.some(f => f !== current && f.name === fn)) {
      setError(functionErrors().name);
      return;
    }
    if (write(renameFunction(source, functions, current, fn))) setSelected(fn);
  }

  const bundle = ready && current && JSON.stringify(functionBundle(source, functions, current));
  const existing = entries?.find(e => e.name === current?.name);
  function store(key: string, previous: string | null, raw: string | null) {
    setAction(null);
    try {
      setError(storeFunction(key, previous, raw) ? "" : t.changed);
      setEntries(readFunctions());
    } catch {
      setError(t.storageError);
    }
  }

  function confirm(action: Action) {
    if (locked) return;
    if (action.kind === "forget") store(action.target.name, action.target.raw, null);
    else if (action.kind === "overwrite") {
      if (bundle && current?.name === action.target.name) store(current.name, action.target.raw, bundle);
    } else if (current?.name === action.target.name && ready && !used.length) {
      const next = source.slice(0, current.start) + source.slice(current.end);
      write(next.trim() ? next : "");
    }
  }

  function load(item: LibraryEntry) {
    // 読み込み時も、一覧取得後に別のタブで更新・削除されていないことを確かめる。
    const latest = readFunctions();
    if (!latest?.some(e => e.name === item.name && e.raw === item.raw)) {
      setEntries(latest);
      setError(latest ? t.changed : t.storageError);
      return;
    }
    const merged = mergeDefinitions(source, functions, item.definitions);
    if (merged.source === undefined) setError(conflict + " · " + merged.conflict);
    else if (functions.length + item.definitions.filter(d => !functions.some(f => f.name === d.name)).length > 32) {
      setError(functionErrors().limit);
    } else if (write(merged.source)) setSelected(item.name);
  }

  const confirmation = action && <div role="alert">
    {action.target.name} · {action.kind === "delete" ? remove : action.kind === "forget" ? forget : overwrite}
    <div className="function-tools">
      <button className="btn" onClick={() => setAction(null)}>{msg.common.cancel}</button>
      <button className="btn primary danger" disabled={locked} onClick={() => confirm(action)}>
        {action.kind === "overwrite" ? t.overwrite : msg.scripts.confirmRemove}
      </button>
    </div>
  </div>;

  return <aside className="function-explorer" aria-label={title}>
    <header><CustomFunctionsIcon size={16} />{title}
      <button className="btn icon" aria-label={add} title={add} data-testid="function-add"
        disabled={!ready || functions.length >= 32} onClick={create}><PlusIcon /></button>
    </header>
    <div className="function-list">
      {functions.map(f => <button key={f.name} className="function-link" aria-current={current === f || undefined}
        title={f.usage} disabled={locked} onClick={() => jump(f.name, f.nameStart)}>{f.name}</button>)}
    </div>
    {current && <div className="function-tools">
      {name === null ? <>
        <button className="btn icon" aria-label={msg.app.rename} title={msg.app.rename} disabled={!ready || !!locations.length}
          data-testid="function-rename" onClick={() => { setAction(null); setName(current.name); }}><MacroIcon kind="edit" /></button>
        <button className="btn icon" aria-label={msg.scripts.remove} title={msg.scripts.remove} disabled={!ready || !!used.length}
          data-testid="function-delete" onClick={() => setAction({ kind: "delete", target: current })}><TrashIcon /></button>
      </> : <>
        <input autoFocus data-local-escape="" aria-label={msg.app.rename} data-testid="function-name" value={name}
          onFocus={e => e.currentTarget.select()} onChange={e => { setName(e.target.value); setError(""); }} disabled={!ready}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") rename();
            if (e.key === "Escape") { setName(null); setError(""); }
          }} />
        <button className="btn icon" aria-label={msg.app.rename} disabled={!ready} onClick={rename}><MacroIcon kind="check" /></button>
        <button className="btn icon" aria-label={msg.common.cancel} onClick={() => { setName(null); setError(""); }}><CloseIcon /></button>
      </>}
    </div>}
    {error && <div role="alert" className="field-error">{error}</div>}
    {action?.kind === "delete" && confirmation}
    {!!used.length && <section><strong>{uses}</strong>{used.map((path, i) => <div key={i}>{path}</div>)}</section>}
    <section>
      <header title={t.libraryHint}><MacroIcon kind="library" />{t.library}
        <button className="btn icon" data-testid="function-library-save" aria-label={msg.commands.save} title={t.libraryHint}
          disabled={!ready || !entries || !bundle || existing?.raw === bundle}
          onClick={() => {
            if (existing) setAction({ kind: "overwrite", target: existing });
            else if (current && bundle) store(current.name, null, bundle);
          }}><SaveIcon /></button>
      </header>
      {!entries && !error && <div role="alert" className="field-error">{t.storageError}</div>}
      {action?.kind !== "delete" && confirmation}
      {entries?.length === 0 && <span>{empty}</span>}
      {entries?.map(item => <div className="function-tools" key={item.name}>
        <span title={item.definitions.map(d => d.name).join(", ")}>{item.name}</span>
        <button className="btn icon" data-testid="function-library-load" aria-label={t.load + " " + item.name} title={t.load}
          disabled={!ready} onClick={() => load(item)}><OpenIcon /></button>
        <button className="btn icon" aria-label={forget + " " + item.name} title={forget}
          disabled={locked} onClick={() => setAction({ kind: "forget", target: item })}><TrashIcon /></button>
      </div>)}
    </section>
  </aside>;
}
