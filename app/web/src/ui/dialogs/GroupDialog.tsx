import { useEffect, useState } from "react";
import { groupKinds, isGroupSpec, type GroupKind, type GroupSpec } from "../../shared/group";
import { MAX_COLUMNS, isRightAligned, summaryLabel, type ColumnMeta } from "../../shared/schema";
import { msg } from "../../shared/i18n";
import type { EngineResultMap, TableInfo } from "../../shared/protocol";
import type { EngineClient } from "../engineClient";
import { Modal } from "../components/Modal";
import { message } from "../appText";
import "../styles/group.css";

type Metric = GroupSpec["metrics"][number];
type Preview = EngineResultMap["previewGroup"];

function label(kind: GroupKind, column?: ColumnMeta) {
  if (kind === "rows") return msg.group.rows;
  if (kind === "count") return msg.group.nonEmpty;
  return summaryLabel(kind, column?.type ?? "text");
}

function metric(column?: ColumnMeta, kind: GroupKind = "rows"): Metric {
  if (!column || kind === "rows") return { kind: "rows", columnId: "", name: msg.group.rows };
  return { kind, columnId: column.id, name: msg.group.output(column.name, label(kind, column)) };
}

function uniqueName(next: Metric, used: string[]): Metric {
  let name = next.name;
  for (let i = 2; used.includes(name); i++) name = next.name + " (" + i + ")";
  return { ...next, name };
}

export function GroupDialog({ source, initial, activeColumnId, engine, onApply, onClose }: {
  source: TableInfo;
  initial?: GroupSpec | undefined;
  activeColumnId: string | undefined;
  engine: EngineClient;
  onApply: (spec: GroupSpec) => Promise<void>;
  onClose: () => void;
}) {
  const g = msg.group;
  const columns = source.columns;
  const find = (id: string) => columns.find(c => c.id === id);
  const [spec, setSpec] = useState<GroupSpec>(() => initial ?? {
    sourceId: source.id, keys: [find(activeColumnId ?? "")?.id ?? columns[0]?.id ?? ""], metrics: [uniqueName(metric(), columns.map(c => c.name))],
  });
  const { keys, metrics } = spec;
  const [preview, setPreview] = useState<Preview>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [expanded, setExpanded] = useState(() => new Set(metrics
    .filter(m => !["rows", "sum", "average"].includes(m.kind)).map(m => m.columnId)));
  const missingKeys = keys.filter(id => !find(id));
  const unavailable = metrics.filter(m => {
    const col = find(m.columnId);
    return m.kind !== "rows" && (!col || !groupKinds(col.type).includes(m.kind));
  });
  const numeric = [...keys.map(id => isRightAligned(find(id)?.type ?? "text")), ...metrics.map(m =>
    !["median", "min", "max"].includes(m.kind) || isRightAligned(find(m.columnId)?.type ?? "number"))];
  const full = keys.length + metrics.length >= MAX_COLUMNS;
  const update = (patch: Partial<GroupSpec>) => {
    setFailure("");
    setPreview(undefined);
    setSpec({ ...spec, ...patch });
  };
  const changeMetric = (i: number, next: Metric) => {
    update({ metrics: metrics.map((m, j) => j === i ? next : m) });
  };
  const option = (kind: GroupKind, col?: ColumnMeta) => {
    const id = col?.id ?? "";
    const matches = (m: Metric) => m.columnId === id && m.kind === kind;
    const checked = metrics.some(matches);
    const toggle = () => {
      const names = [...keys.map(key => find(key)?.name ?? ""), ...metrics.map(m => m.name)];
      update({ metrics: checked ? metrics.filter(m => !matches(m)) : [...metrics, uniqueName(metric(col, kind), names)] });
    };
    const text = label(kind, col);
    return <label key={kind}>
      <input type="checkbox" aria-label={col ? g.output(col.name, text) : text}
        checked={checked} disabled={full && !checked} onChange={toggle} />
      {text}
    </label>;
  };

  // 列名の入力中は待ち、直前の条件の結果を新しい条件に表示しない。
  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      if (!isGroupSpec(spec)) {
        setPreview({ ok: false, message: msg.group.invalid });
        return;
      }
      try {
        const result = await engine.request({ type: "previewGroup", spec });
        if (current) setPreview(result);
      } catch (e) {
        if (current) setPreview({ ok: false, message: message(e) });
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [spec, engine]);

  const apply = async () => {
    setSaving(true);
    try {
      await onApply(spec);
    } catch (e) {
      setFailure(message(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal wide title={initial ? g.edit : g.create} onClose={() => { if (!saving) onClose(); }} footer={
      <>
        <button className="btn" disabled={saving} onClick={onClose}>{msg.common.cancel}</button>
        <button className="btn primary" disabled={saving || !preview?.ok || !preview.count} onClick={() => void apply()}>
          {initial ? g.update : g.run}
        </button>
      </>
    }>
      <p className="modal-lead">{source.name}{source.filter && <> · {g.filtered}</>}</p>
      <fieldset className="group-editor" disabled={saving}>
        <section>
          <strong>{g.keys}</strong>
          <div className="group-list">
            {[...missingKeys, ...columns.map(c => c.id)].map(id => {
              const checked = keys.includes(id);
              const name = find(id)?.name ?? "—";
              return <label key={id}>
                <input type="checkbox" checked={checked} disabled={full && !checked}
                  onChange={() => update({ keys: checked ? keys.filter(k => k !== id) : [...keys, id] })} />
                <span title={name}>{name}</span>
              </label>;
            })}
          </div>
        </section>
        <section>
          <div className="group-heading"><strong>{g.method}</strong>{option("rows")}</div>
          <div className="group-list">
            {unavailable.map((m, i) => <label key={i}>
              <input type="checkbox" checked onChange={() => update({ metrics: metrics.filter(item => item !== m) })} />
              {m.name} —
            </label>)}
            {columns.map(col => {
              const kinds = groupKinds(col.type);
              const open = expanded.has(col.id);
              const others: GroupKind[] = kinds.filter(k => k !== "rows" && k !== "sum" && k !== "average");
              const selected = metrics.filter(m => m.columnId === col.id && others.includes(m.kind));
              return <div key={col.id}>
                <div className="group-methods">
                  <button type="button" aria-expanded={open} title={col.name} onClick={() => {
                    const next = new Set(expanded);
                    if (open) next.delete(col.id);
                    else next.add(col.id);
                    setExpanded(next);
                  }}>
                    <span>{col.name}</span>
                    {!open && selected.length > 0 && <b>{selected.length}</b>}
                  </button>
                  {kinds.includes("sum") && <>{option("sum", col)}{option("average", col)}</>}
                </div>
                {open && <div className="group-more">{others.map(k => option(k, col))}</div>}
              </div>;
            })}
          </div>
        </section>
      </fieldset>
      <section className="group-preview" aria-busy={!preview}>
        <div className="group-heading">
          <strong>{g.preview} · {preview?.ok ? preview.count.toLocaleString() : "…"}</strong>
          {failure ? <span role="alert">{failure}</span> : preview && !preview.ok && <span role="alert">{preview.message}</span>}
          {preview?.ok && preview.errors > 0 && <span role="status">{g.errors(preview.errors)}</span>}
          {preview?.ok && !preview.count && !preview.errors && <span role="status">{msg.commands.reasons.noRowValues}</span>}
        </div>
        <div>
          <table>
            <thead><tr>
              {keys.map(id => <th key={id}>{find(id)?.name ?? "—"}</th>)}
              {metrics.map((m, i) => <th key={i} className="numeric">
                <div className="group-name">
                  <span aria-hidden="true">{m.name}</span>
                  <input aria-label={g.name} title={m.name} value={m.name} disabled={saving}
                    onChange={e => changeMetric(i, { ...m, name: e.target.value })} />
                </div>
              </th>)}
            </tr></thead>
            {preview?.ok && <tbody>{preview.rows.map((row, i) => <tr key={i}>{row.map((v, j) =>
              <td key={j} className={numeric[j] ? "numeric" : undefined} title={v}>{v}</td>)}</tr>)}</tbody>}
          </table>
        </div>
      </section>
    </Modal>
  );
}
