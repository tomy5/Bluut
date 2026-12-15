import { useMemo, useState } from "react";
import { locale, msg } from "../../shared/i18n";
import { ChevronDownIcon, ChevronRightIcon } from "../components/icons";

type Row = { key: string; label: string; count: number; empty?: boolean };
type Group = { key: string; label: string; title: string; rows: Row[]; children: Group[] };

function dateGroups(rows: Row[], search: string) {
  const year = new Intl.DateTimeFormat(locale, { year: "numeric", timeZone: "UTC" });
  const month = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
  const yearMonth = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" });
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" });
  const groups: Group[] = [];
  const shown: Row[] = [];
  const query = search.trim().toLocaleLowerCase(locale);
  // 候補は日付順。表示用の文言だけを翻訳し、選択には元の ISO 日付を使う。
  for (const row of rows) {
    if (row.empty) {
      if (row.label.toLocaleLowerCase(locale).includes(query)) {
        groups.push({ key: row.key, label: row.label, title: row.label, rows: [row], children: [] });
        shown.push(row);
      }
      continue;
    }
    const date = new Date(row.key);
    const title = yearMonth.format(date);
    const label = day.format(date);
    // 「1月」で「11月」、「1日」で「21日」がヒットしないよう、数字の途中からは照合しない。
    if (query && !row.key.includes(query)) {
      const matches = [title, label].some((s) => {
        const index = s.toLocaleLowerCase(locale).indexOf(query);
        return index === 0 || (index > 0 && !/\d/.test(s[index - 1]!));
      });
      if (!matches) continue;
    }
    shown.push(row);
    const y = row.key.slice(0, 4);
    const m = row.key.slice(0, 7);
    let parent = groups.at(-1);
    if (parent?.key !== y) {
      const name = year.format(date);
      parent = { key: y, label: name, title: name, rows: [], children: [] };
      groups.push(parent);
    }
    let branch = parent.children.at(-1);
    if (branch?.key !== m) {
      branch = { key: m, label: month.format(date), title, rows: [], children: [] };
      parent.children.push(branch);
    }
    parent.rows.push(row);
    branch.rows.push(row);
    branch.children.push({ key: row.key, label, title: row.key, rows: [row], children: [] });
  }
  return { groups, shown };
}

type Props = {
  rows: Row[];
  search: string;
  selected: Set<string>;
  onSelect: (rows: Row[], on: boolean) => void;
};

export function DateFilterValues({ rows, search, selected, onSelect }: Props) {
  const { groups, shown } = useMemo(() => dateGroups(rows, search), [rows, search, locale]);
  const [expanded, setExpanded] = useState(new Set<string>());
  const searching = search.trim() !== "";
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const toggle = (key: string) => {
    const next = new Set(searching ? collapsed : expanded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    if (searching) setCollapsed(next);
    else setExpanded(next);
  };

  function choice(label: string, items: Row[], showCount = true) {
    const picked = items.filter((r) => selected.has(r.key)).length;
    const partial = picked > 0 && picked < items.length;
    return (
      <label>
        <input
          type="checkbox"
          ref={(input) => { if (input) input.indeterminate = partial; }}
          disabled={items.length === 0}
          checked={items.length > 0 && picked === items.length}
          onChange={(e) => onSelect(items, e.target.checked)}
        />
        <span className="filter-value">{label}</span>
        {showCount && <span className="filter-count" aria-hidden="true">{items.reduce((n, r) => n + r.count, 0).toLocaleString(locale)}</span>}
      </label>
    );
  }

  function item(group: Group) {
    const open = searching ? !collapsed.has(group.key) : expanded.has(group.key);
    const Arrow = open ? ChevronDownIcon : ChevronRightIcon;
    return (
      <li key={group.key}>
        <div className="date-filter-row">
          {group.children.length > 0 && (
            <button type="button" aria-label={group.title} aria-expanded={open} onClick={() => toggle(group.key)}>
              <Arrow size={16} />
            </button>
          )}
          {choice(group.label, group.rows)}
        </div>
        {open && group.children.length > 0 && <ul>{group.children.map(item)}</ul>}
      </li>
    );
  }

  return (
    <ul className="filter-list date-filter" data-testid="filter-values">
      <li className="date-filter-row">{choice(msg.filter.selectAll, shown, false)}</li>
      {groups.map(item)}
      {shown.length === 0 && <li className="filter-none">{msg.filter.noMatch}</li>}
    </ul>
  );
}
