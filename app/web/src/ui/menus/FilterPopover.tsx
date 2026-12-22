// 列ヘッダーから並べ替えと絞り込みを選ぶ。並べ替えは入力途中の条件を適用しない。
//
// 「絞り込む」（Enter）で決め、「条件を消す」でこの列の条件だけを消す。Esc で閉じる。

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ColumnMeta } from "../../shared/schema";
import type { FilterCondition, FilterValuesResult } from "../../shared/protocol";
import { msg } from "../../shared/i18n";
import { filterKindLabel } from "../../shared/filterLabels";
import { FilterInputs, initialCondition, kindsFor } from "./FilterInputs";
import { DateFilterValues } from "./DateFilterValues";
import { SortAscendingIcon, SortDescendingIcon, SortMultiIcon } from "../components/icons";
import { formatShortcut, matchesShortcut, SHORTCUTS } from "../commands/shortcuts";

const sortOptions = [
  { command: "sortAscending", direction: "asc", Icon: SortAscendingIcon },
  { command: "sortDescending", direction: "desc", Icon: SortDescendingIcon },
  { command: "sortMulti", direction: "multi", Icon: SortMultiIcon },
] as const;

const nf = new Intl.NumberFormat("ja-JP");

type Kind = FilterCondition["kind"];

const EMPTY_KEY = "\u0000empty";

type Props = {
  column: ColumnMeta;
  /** この列の今の条件（なければ null） */
  current: FilterCondition | null;
  /** 欄を出す位置（画面上の、列ヘッダーの左下） */
  anchor: { left: number; top: number };
  loadValues: () => Promise<FilterValuesResult>;
  /** 条件を決める（null ならこの列の条件を消す）。うまくいかなければ理由を返す */
  apply: (condition: FilterCondition | null) => Promise<string | null>;
  sortBlocked: string | null;
  onSort: (direction: "asc" | "desc" | "multi") => void;
  onClose: () => void;
};

export function FilterPopover({ column, current, anchor, loadValues, apply, sortBlocked, onSort, onClose }: Props) {
  const [values, setValues] = useState<FilterValuesResult | null>(null);
  const isDate = column.type === "date" || column.type === "datetime";
  const listable = isDate || column.type === "text" || column.type === "choice" || column.type === "boolean";
  const kinds = kindsFor(column, values === null || values.ok);
  const [draft, setDraft] = useState<FilterCondition>(current ?? initialCondition(listable ? "values" : "range"));
  const kind = draft.kind;
  const setKind = (next: Kind) => {
    setError(null);
    setDraft(initialCondition(next, draft));
  };
  /** 値を選ぶ：選んでいる値（空のセルは EMPTY_KEY）。null なら「すべて」（一覧が届いたら全部を選ぶ） */
  const [checked, setChecked] = useState<Set<string> | null>(
    current?.kind === "values" ? new Set([...current.values, ...(current.empty ? [EMPTY_KEY] : [])]) : null,
  );
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(anchor);

  useEffect(() => {
    if (!listable) return;
    let alive = true;
    loadValues().then(
      (r) => alive && setValues(r),
      () => alive && setValues({ ok: false }),
    );
    return () => {
      alive = false;
    };
  }, [listable, loadValues]);

  // テキストの候補数が上限を超えた場合や一覧の取得に失敗した場合の代替条件。
  useEffect(() => {
    if (values && !values.ok && kind === "values") {
      if (column.type === "text") setKind("contains");
      if (isDate) setKind("range");
    }
  }, [values, kind, column.type, isDate]);

  // 画面からはみ出さないよう、左右と上下を収める
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(anchor.top, window.innerHeight - box.height - 8));
    setPosition({ left, top });
  }, [anchor, kind, values, error]);

  // 初めは条件の入力欄（なければ条件の選び方）にフォーカスする
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("select");
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  }, [kind]);

  // 外を押したら閉じる
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const list = values?.ok ? values : null;
  const selected = useMemo(() => {
    if (checked) return checked;
    const keys = new Set(list?.values.map((v) => v.value));
    if (list?.empty) keys.add(EMPTY_KEY);
    return keys;
  }, [list, checked]);
  const rows = useMemo(() => {
    if (!list) return [];
    const rows = list.values.map((v) => ({ key: v.value, empty: false, label: v.value === "" ? msg.filter.emptyText : v.value, count: v.count }));
    if (list.empty > 0) rows.push({ key: EMPTY_KEY, label: msg.filter.emptyCell, count: list.empty, empty: true });
    return rows;
  }, [list]);
  const q = search.trim().toLowerCase();
  const shown = isDate || !q ? rows : rows.filter((r) => r.label.toLowerCase().includes(q));

  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setChecked(next);
  };
  /** 見えている値（一覧の中を探しているときは、その結果）を、すべて選ぶか外す */
  const setRows = (rows: { key: string }[], on: boolean) => {
    const next = new Set(selected);
    for (const r of rows) {
      if (on) next.add(r.key);
      else next.delete(r.key);
    }
    setChecked(next);
  };

  const condition = (): FilterCondition | string => {
    if (kind !== "values") return draft;
    if (!list) return msg.filter.loading;
    const picked = list.values.map((v) => v.value).filter((v) => selected.has(v));
    return { kind, values: picked, empty: selected.has(EMPTY_KEY) };
  };

  const submit = async (next: FilterCondition | null) => {
    if (applying) return;
    setApplying(true);
    setError(null);
    const problem = await apply(next);
    setApplying(false);
    if (problem) setError(problem);
    else onClose();
  };

  const onApply = () => {
    const c = condition();
    if (typeof c === "string") setError(c);
    else void submit(c);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const sort = sortOptions.find(({ command }) => matchesShortcut(e, SHORTCUTS[command]));
    if (sort && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      if (!applying && !sortBlocked && !e.repeat) onSort(sort.direction);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      onApply();
    }
  };

  return (
    <div
      ref={ref}
      className="filter-popover"
      role="dialog"
      aria-label={msg.filter.title(column.name)}
      data-testid="filter-popover"
      style={{ left: position.left, top: position.top }}
      onKeyDown={onKeyDown}
    >
      <div className="filter-sort">
        {sortOptions.map(({ command, direction, Icon }) => (
          <button
            type="button"
            key={command}
            className="menu-item"
            disabled={applying || sortBlocked !== null}
            title={formatShortcut(SHORTCUTS[command])}
            aria-description={sortBlocked ?? undefined}
            onClick={() => onSort(direction)}
          >
            <Icon size={18} />
            <span className="menu-label">{msg.commands[command]}</span>
            <span className="menu-shortcut" aria-hidden="true">{formatShortcut(SHORTCUTS[command])}</span>
          </button>
        ))}
      </div>
      <div className="filter-title">{msg.filter.title(column.name)}</div>
      <label className="filter-row">
        <span className="filter-label">{msg.filter.condition}</span>
        <select value={kind} data-testid="filter-kind" title={kind === "edgeSpace" ? msg.dataCheck.edgeSpaceHint : undefined} onChange={(e) => setKind(e.target.value as Kind)}>
          {kinds.map((k) => (
            <option key={k} value={k} title={k === "edgeSpace" ? msg.dataCheck.edgeSpaceHint : undefined}>
              {filterKindLabel(k)}
            </option>
          ))}
        </select>
      </label>
      {kind === "values" &&
        (list ? (
          <div className="filter-values">
            {(isDate || list.values.length + (list.empty > 0 ? 1 : 0) > 8) && (
              <input
                type="search"
                className="filter-search"
                placeholder={msg.filter.search}
                value={search}
                data-testid="filter-search"
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            {isDate ? (
              <DateFilterValues rows={shown} search={search} selected={selected} onSelect={setRows} />
            ) : (
              <>
                <div className="filter-all">
                  <button type="button" className="link-button" onClick={() => setRows(shown, true)}>
                    {msg.filter.selectAll}
                  </button>
                  <button type="button" className="link-button" onClick={() => setRows(shown, false)}>
                    {msg.filter.clearAll}
                  </button>
                </div>
                <ul className="filter-list" data-testid="filter-values">
                  {shown.map((r) => (
                    <li key={r.key}>
                      <label>
                        <input type="checkbox" checked={selected.has(r.key)} onChange={() => toggle(r.key)} />
                        <span className={`filter-value${r.key === EMPTY_KEY || r.key === "" ? " muted" : ""}`}>{r.label}</span>
                        <span className="filter-count">{nf.format(r.count)}</span>
                      </label>
                    </li>
                  ))}
                  {shown.length === 0 && <li className="filter-none">{msg.filter.noMatch}</li>}
                </ul>
              </>
            )}
          </div>
        ) : (
          <p className="filter-note">{msg.filter.loadingDots}</p>
        ))}
      <FilterInputs column={column} value={draft} change={next => { setError(null); setDraft(next); }} />
      {values && !values.ok && column.type === "text" && (
        <p className="filter-note">{msg.filter.tooMany}</p>
      )}
      {error && (
        <p className="filter-error" role="alert" data-testid="filter-error">
          {error}
        </p>
      )}
      <div className="filter-actions">
        {current && (
          <button type="button" className="btn" data-testid="filter-remove" disabled={applying} onClick={() => void submit(null)}>
            {msg.filter.clear}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          {msg.filter.cancel}
        </button>
        <button type="button" className="btn primary" data-testid="filter-apply" disabled={applying} onClick={onApply}>
          {applying ? msg.filter.applying : msg.filter.apply}
        </button>
      </div>
    </div>
  );
}
