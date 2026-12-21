import { useState } from "react";
import type { MacroPause, MacroValue } from "../../shared/protocol";
import { debugMessages } from "../../shared/i18n/debug";
import { msg } from "../../shared/i18n";
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, MacroIcon, PlusIcon, TrashIcon } from "../components/icons";
import { evaluateWatch } from "./watchExpression";

type Props = {
  paused: MacroPause | null;
  previous: MacroPause | null;
  expressions: string[];
  update: (expressions: string[]) => void;
};

export function MacroWatch({ paused, previous, expressions, update }: Props) {
  const t = debugMessages();
  const [edit, setEdit] = useState<{ original?: string; text: string } | null>(null);
  const [expanded, setExpanded] = useState(new Set<string>());
  const text = edit?.text.trim() ?? "";
  const duplicate = expressions.includes(text) && text !== edit?.original;

  function row(name: string, item: MacroValue | undefined, old: MacroValue | undefined, path: string, index?: number) {
    const open = expanded.has(path);
    const changed = item && old && (item.kind !== old.kind || item.value !== old.value ||
      (item.children && JSON.stringify(item.children) !== JSON.stringify(old.children)));
    const value = item ? (item.kind === "string" ? JSON.stringify(item.value) + (item.truncated ? "…" : "") : item.value) : paused ? t.unavailable : "—";
    return <div key={path} className="watch-row">
      <dt title={name}>
        {!!item?.children?.length && <button type="button" aria-expanded={open} aria-label={name}
          onClick={() => {
            const next = new Set(expanded);
            if (open) next.delete(path); else next.add(path);
            setExpanded(next);
          }}>{open ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}</button>}
        <span>{name}</span>
      </dt>
      <dd data-changed={changed || undefined} title={changed ? t.valueChanged + " · " + value : value}>{value}</dd>
      {index !== undefined && <dd className="watch-actions">
        <button title={t.editWatch} aria-label={t.editWatch + " " + name} onClick={() => setEdit({ original: name, text: name })}><MacroIcon kind="edit" size={14} /></button>
        <button title={t.removeWatch} aria-label={t.removeWatch + " " + name} onClick={() => {
          update(expressions.filter((_, i) => i !== index));
          setEdit(null);
        }}><TrashIcon size={14} /></button>
      </dd>}
      {open && !!item?.children?.length && <dd className="watch-children"><dl>
        {item.children.map(child => row(child.name, child, old?.children?.find(v => v.name === child.name), path + "/" + JSON.stringify(child.name)))}
      </dl>{item.truncated && "…"}</dd>}
    </div>;
  }

  return <section className="macro-watch" data-testid="macro-variables" aria-label={t.watch}>
    <div className="sidebar-heading">
      <h2><MacroIcon kind="watch" />{t.watch}</h2>
      <button className="btn icon" title={t.addWatch} aria-label={t.addWatch} onClick={() => setEdit({ text: "" })}><PlusIcon size={14} /></button>
    </div>
    <div className="watch-scroll">
      {edit && <form className="watch-form" key={edit.original ?? ""} onSubmit={event => {
        event.preventDefault();
        if (!text || duplicate) return;
        update(!edit.original ? [text, ...expressions] : expressions.map(e => e === edit.original ? text : e));
        setEdit(null);
      }}>
        <input autoFocus maxLength={512} placeholder={t.expression} aria-label={t.expression} value={edit.text}
          onChange={e => setEdit({ ...edit, text: e.target.value })}
          onKeyDown={e => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.stopPropagation();
              setEdit(null);
            }
          }} />
        <button type="submit" disabled={!text || duplicate} title={!edit.original ? t.addWatch : t.editWatch} aria-label="OK"><MacroIcon kind="check" /></button>
        <button type="button" title={msg.common.cancel} aria-label={msg.common.cancel} onClick={() => setEdit(null)}><CloseIcon size={14} /></button>
        {duplicate && <small>{t.duplicateWatch}</small>}
      </form>}
      <dl data-testid="watch-list">{expressions.map((expr, i) =>
        row(expr, paused ? evaluateWatch(expr, paused.variables) : undefined,
          previous ? evaluateWatch(expr, previous.variables) : undefined, "watch:" + JSON.stringify(expr), i))}</dl>
      <strong>{t.locals}</strong>
      {paused ? <div data-testid="macro-watch">
        {paused.variables.length ? <dl>{paused.variables.map(v =>
          row(v.name, v, previous?.stack?.[0]?.name === paused.stack?.[0]?.name
            ? previous?.variables.find(p => p.name === v.name) : undefined, "local:" + v.name))}</dl> : t.empty}
      </div> : <div>{t.inspect}</div>}
    </div>
  </section>;
}
