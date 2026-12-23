import { useEffect, useRef, useState } from "react";
import type { ColumnFilter, EngineResultMap, FilterCondition, TableInfo } from "../../shared/protocol";
import type { ColumnMeta } from "../../shared/schema";
import { msg } from "../../shared/i18n";
import { filterKindLabel } from "../filterLabels";
import type { EngineClient } from "../engineClient";
import { filterSummary } from "../filterSummary";
import { message } from "../appText";
import { Modal } from "../components/Modal";
import { CloseIcon, PlusIcon } from "../components/icons";
import { FilterInputs, initialCondition, kindsFor } from "../menus/FilterInputs";

function newFilter(column: ColumnMeta): ColumnFilter {
  const kind = column.type === "number" || column.type === "currency" ? "gte" : kindsFor(column, false)[0]!;
  return { columnId: column.id, condition: initialCondition(kind) };
}

function ConditionRow({ columns, item, change, remove }: {
  columns: ColumnMeta[];
  item: ColumnFilter;
  change: (item: ColumnFilter) => void;
  remove: () => void;
}) {
  const { columnId, condition } = item;
  const column = columns.find(c => c.id === columnId);
  const kinds = column ? kindsFor(column, false).filter(k => k !== "duplicated") : [];
  const set = (next: FilterCondition) => change({ columnId, condition: next });
  return <div className="advanced-row">
    <select aria-label={msg.commands.groups.column} value={columnId} onChange={e => {
      const col = columns.find(c => c.id === e.target.value);
      if (col) change(newFilter(col));
    }}>
      {!column && <option value={columnId} disabled>—</option>}
      {columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
    <select aria-label={msg.filter.condition} value={condition.kind} onChange={e => {
      const kind = kinds.find(k => k === e.target.value);
      if (!kind) return;
      set(initialCondition(kind, condition));
    }}>
      {!kinds.some(k => k === condition.kind) && <option value={condition.kind} disabled>—</option>}
      {kinds.map(k => <option key={k} value={k}>{filterKindLabel(k)}</option>)}
    </select>
    <div className="advanced-value">
      {column && (condition.kind === "values" ? <div className="advanced-options">
        {(column.type === "boolean" ? ["TRUE", "FALSE"] : column.options.map(o => o.label)).map(value => (
          <label key={value}>
            <input type="checkbox" checked={condition.values.includes(value)} onChange={e =>
              set({ kind: "values", empty: condition.empty, values: e.target.checked ? [...condition.values, value] : condition.values.filter(v => v !== value) })} />
            {value}
          </label>
        ))}
        <label><input type="checkbox" checked={condition.empty} onChange={e => set({ ...condition, empty: e.target.checked })} />
          {msg.filter.emptyCell}
        </label>
      </div> : <FilterInputs column={column} value={condition} change={set} />)}
    </div>
    <button type="button" className="btn icon" aria-label={msg.scripts.remove} onClick={remove}><CloseIcon /></button>
  </div>;
}

export function AdvancedFilterDialog({ table, engine, onApply, onSave, onClose, suspended }: {
  table: TableInfo;
  engine: EngineClient;
  suspended?: boolean;
  onApply: (groups: ColumnFilter[][]) => Promise<void>;
  onSave: (groups: ColumnFilter[][]) => void;
  onClose: () => void;
}) {
  const t = msg.advancedFilter;
  const { columns } = table;
  const filters = table.filter?.conditions;
  const [groups, setGroups] = useState(() => {
    if (table.filter?.groups?.length) return table.filter.groups;
    return filters?.length || !columns.length ? [] : [[newFilter(columns[0]!)]];
  });
  const [preview, setPreview] = useState<EngineResultMap["previewFilter"]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const editor = useRef<HTMLFieldSetElement>(null);
  const update = (next: ColumnFilter[][]) => {
    setError("");
    setPreview(undefined);
    setGroups(next.filter(g => g.length));
  };
  const append = (index: number) => {
    const group = groups[index] ?? [];
    const column = columns.find(c => !group.some(f => f.columnId === c.id)) ?? columns[0]!;
    const next = groups.slice();
    next[index] = [...group, newFilter(column)];
    update(next);
    requestAnimationFrame(() => {
      editor.current?.querySelectorAll(".advanced-group")[index]?.querySelectorAll<HTMLSelectElement>(".advanced-row > select:first-child")[group.length]?.focus();
    });
  };

  // 入力を始める前にエラーを表示しない。未入力の行がある間は適用も止める。
  const incomplete = groups.some(group => group.some(({ condition: c }) =>
    "text" in c ? !c.text : "value" in c ? !c.value.trim() : "min" in c ? !c.min.trim() && !c.max.trim()
      : c.kind === "values" && !c.values.length && !c.empty));
  useEffect(() => {
    if (incomplete || busy) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const result = await engine.request({ type: "previewFilter", tableId: table.id, groups, filters }, undefined, undefined, signal);
        if (!signal.aborted) setPreview(result);
      } catch (e) {
        if (!signal.aborted) setPreview({ ok: false, message: message(e) });
      }
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [groups, filters, engine, table.id, incomplete, busy]);

  const apply = async () => {
    if (busy || incomplete || (preview && !preview.ok)) return;
    setBusy(true);
    try { await onApply(groups); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const problem = error || (preview && !preview.ok ? preview.message : "");
  return <Modal wide title={t.title} onClose={() => { if (!busy && !suspended) onClose(); }} footer={<>
    <button className="btn" disabled={busy || !preview?.ok || (!groups.length && !filters?.length)}
      onClick={() => onSave(groups)}>{t.save}</button>
    <span className="spacer" />
    <button className="btn" disabled={busy} onClick={onClose}>{msg.filter.cancel}</button>
    <button className="btn primary" disabled={busy || !preview?.ok} onClick={() => void apply()}>{msg.validation.apply}</button>
  </>}>
    {!!filters?.length && <div className="advanced-summary">
      {msg.commands.groups.column} · {filterSummary(table, filters, [])}
    </div>}
    <fieldset className="advanced-editor" ref={editor} disabled={busy} onKeyDown={e => {
      if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) {
        e.preventDefault();
        void apply();
      }
    }}>
      <div className="advanced-scroll">
        {groups.map((group, i) => <div className="advanced-group" key={i}>
          {i > 0 && <strong className="advanced-or">{t.or}</strong>}
          {group.map((item, j) => <div key={j}>
            {j > 0 && <span className="advanced-and">{t.and}</span>}
            <ConditionRow columns={columns} item={item}
              change={next => update(groups.map((g, gi) => gi === i ? g.map((c, ci) => ci === j ? next : c) : g))}
              remove={() => update(groups.map((g, gi) => gi === i ? g.filter((_, ci) => ci !== j) : g))} />
          </div>)}
          <button type="button" className="btn" onClick={() => append(i)}><PlusIcon />{t.add}</button>
        </div>)}
      </div>
      <div className="advanced-actions">
        <button className="btn" disabled={!columns.length} onClick={() => append(groups.length)}><PlusIcon />{groups.length ? t.addGroup : t.add}</button>
        {groups.length > 0 && <button className="btn" onClick={() => update([])}>{msg.filter.clearAll}</button>}
      </div>
    </fieldset>
    <div className="advanced-preview" aria-live="polite">
      {problem ? <span role="alert">{problem}</span>
        : <>{t.matching}　<strong>{preview?.ok ? preview.count.toLocaleString() : incomplete ? "—" : "…"}</strong> / {(table.filter?.totalRows ?? table.rowCount).toLocaleString()}</>}
    </div>
  </Modal>;
}
