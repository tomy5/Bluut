import { useEffect, useState } from "react";
import { msg } from "../../shared/i18n";
import type { CellRange, EngineResultMap, TableInfo } from "../../shared/protocol";
import { nf } from "../appText";
import type { EngineClient } from "../engineClient";

export function SelectionSummary({ engine, table, range }: {
  engine: EngineClient;
  table: TableInfo;
  range: CellRange;
}) {
  const columns = table.columns.slice(range.colStart, range.colEnd);
  const [chosen, setChosen] = useState<string>();
  const column = columns.find(c => c.id === chosen)
    ?? columns.find(c => c.type === "number" || c.type === "currency")
    ?? columns[0];
  if (!column) return null;
  return (
    <span className="selection-summary" data-testid="selection-summary">
      {columns.length > 1 && (
        <select aria-label={msg.commands.reasons.summarySelect} value={column.id} title={column.name}
          onChange={e => setChosen(e.target.value)}>
          {columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <Values
        key={JSON.stringify([table.revision, column.id, range.rowStart, range.rowEnd])}
        engine={engine} tableId={table.id} columnId={column.id} rowStart={range.rowStart} rowEnd={range.rowEnd}
      />
    </span>
  );
}

// 範囲や表が変わったら表示を破棄し、前のリクエストが遅れて届いても表示しない。
function Values({ engine, tableId, columnId, rowStart, rowEnd }: {
  engine: EngineClient;
  tableId: string;
  columnId: string;
  rowStart: number;
  rowEnd: number;
}) {
  const [result, setResult] = useState<EngineResultMap["selectionSummary"]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // ドラッグ途中の範囲をすべて Worker に積まない。
    const timer = window.setTimeout(() => {
      engine.request({ type: "selectionSummary", tableId, columnId, rowStart, rowEnd })
        .then(setResult, () => setFailed(true));
    }, 80);
    return () => window.clearTimeout(timer);
  }, [engine, tableId, columnId, rowStart, rowEnd]);
  if (!result) return failed ? "—" : "…";
  const labels = msg.schema.summary;
  return (
    <>
      {result.sum !== undefined && <span>{labels.sum} <b>{result.sum}</b></span>}
      {result.average !== undefined && <span>{labels.average} <b>{result.average}</b></span>}
      <span>{labels.count} <b>{nf.format(result.count)}</b></span>
      {result.excluded > 0 && <span>· {msg.grid.summaryExcluded(nf.format(result.excluded))}</span>}
    </>
  );
}
