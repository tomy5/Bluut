import { useState } from "react";
import type { ColumnFilter, SavedFilter, TableInfo } from "../../shared/protocol";
import { msg } from "../../shared/i18n";
import { filterLabels } from "../../shared/filterLabels";
import { filterSummary } from "../filterSummary";
import { Modal } from "../components/Modal";
import { SaveIcon } from "../components/icons";
import { RibbonDropdown } from "../menus/RibbonDropdown";
import { AdvancedFilterDialog } from "./AdvancedFilterDialog";
import type { ActionContext } from "../actions/context";
import type { filterActions } from "../actions/filter";
import { message } from "../appText";
import "../styles/savedFilters.css";

function Presets({ table, draft, onChange, onClose }: {
  table: TableInfo;
  draft: SavedFilter | null;
  onChange: (next: SavedFilter[]) => Promise<void>;
  onClose: () => void;
}) {
  const t = msg.filter;
  const [list, setList] = useState(table.savedFilters ?? []);
  const [name, setName] = useState(draft?.name ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const names = list.map(p => p.name.trim());
  const valid = draft ? !!name.trim() : names.every(Boolean) && new Set(names).size === names.length;
  const overwrite = draft && names.includes(name.trim());
  const submit = async () => {
    if (!valid || busy) return;
    const next = list.map(p => ({ ...p, name: p.name.trim() }));
    if (draft) {
      const index = names.indexOf(name.trim());
      next[index < 0 ? next.length : index] = { ...draft, name: name.trim() };
    }
    setBusy(true);
    try { await onChange(next); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  return <Modal title={draft ? filterLabels().save : t.manage} onClose={() => { if (!busy) onClose(); }} footer={<>
    <button className="btn" disabled={busy} onClick={onClose}>{msg.common.cancel}</button>
    <button className="btn primary" disabled={busy || !valid} onClick={() => void submit()}>
      {overwrite ? msg.app.overwrite : draft ? msg.commands.save : msg.validation.apply}
    </button>
  </>}>
    <fieldset className="preset-editor" disabled={busy}>
      {draft ? <>
        <label>{t.presetName}<input value={name} onChange={e => setName(e.target.value)} /></label>
        <p>{filterSummary(table, draft.filters, draft.groups)}</p>
      </> : list.map((p, i) => <div key={i}>
        <div className="preset-controls">
          <input aria-label={t.presetName} value={p.name} onChange={e =>
            setList(list.map((item, j) => i === j ? { ...item, name: e.target.value } : item))} />
          <button className="btn" onClick={() => setList(list.filter(item => item !== p))}>{t.removePreset}</button>
        </div>
        <p>{filterSummary(table, p.filters, p.groups)}</p>
      </div>)}
      {(error || (!draft && !valid)) && <p role="alert">{error || t.invalidPreset}</p>}
    </fieldset>
  </Modal>;
}

export function useFilterDialogs(ctx: ActionContext, actions: ReturnType<typeof filterActions>, finishEdit: () => Promise<boolean>) {
  const { activeTable: table, engine, apply, fail, grid } = ctx;
  const [advanced, setAdvanced] = useState(false);
  const [preset, setPreset] = useState<SavedFilter | null>();
  const open = async () => {
    if (await finishEdit()) setAdvanced(true);
  };
  const save = (groups: ColumnFilter[][]) => setPreset({
    name: table?.filter?.name ?? "", filters: table?.filter?.conditions ?? [], groups,
  });
  const choose = async (key: string) => {
    if (!table || !await finishEdit()) return;
    if (key === "save") save(table.filter?.groups ?? []);
    else if (key === "manage") setPreset(null);
    else {
      const item = table.savedFilters?.[Number(key)];
      if (!item) return;
      try { await actions.applyConditions(item.groups, item.filters); }
      catch (e) { fail(e); }
      finally { grid.current?.focus(); }
    }
  };
  const menu = (disabledReason: string | null) => <RibbonDropdown
    icon={<SaveIcon size={22} />} label={msg.filter.presets} menuLabel={msg.filter.presets} disabledReason={disabledReason}
    options={[
      ...(table?.savedFilters ?? []).map((item, i) => ({ value: String(i), title: item.name })),
      { value: "save", title: msg.filter.saveCurrent, disabled: !table?.filter || table.filter.outdated },
      { value: "manage", title: msg.filter.manage, disabled: !table?.savedFilters?.length },
    ]}
    onChoose={key => void choose(key)}
  />;
  const dialogs = table && engine && <>
    {advanced && <div hidden={preset !== undefined}>
      <AdvancedFilterDialog table={table} engine={engine} suspended={preset !== undefined}
        onClose={() => setAdvanced(false)} onSave={save} onApply={async groups => {
          await actions.applyConditions(groups);
          setAdvanced(false);
        }} />
    </div>}
    {preset !== undefined && <Presets table={table} draft={preset} onClose={() => setPreset(undefined)}
      onChange={async savedFilters => {
        const r = await engine.request({ type: "setSavedFilters", tableId: table.id, savedFilters });
        apply(r.workbook);
        setPreset(undefined);
      }} />}
  </>;
  return { open, menu, dialogs };
}
