import { useEffect, useRef, useState } from "react";
import { msg } from "../../shared/i18n";
import type { EngineResultMap } from "../../shared/protocol";
import { message } from "../appText";
import { Modal } from "../components/Modal";
import type { EngineClient } from "../engineClient";
import "../styles/group.css";

export function GroupDetailsDialog({ tableId, row, engine, onClose }: {
  tableId: string; row: number; engine: EngineClient; onClose: () => void;
}) {
  const [pages, setPages] = useState([0]);
  const [data, setData] = useState<EngineResultMap["groupDetails"]>();
  const start = pages[pages.length - 1]!;
  const g = msg.group;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (data?.ok) scroller.current?.focus({ preventScroll: true });
  }, [data]);
  useEffect(() => {
    let current = true;
    setData(undefined);
    engine.request({ type: "groupDetails", tableId, row, start }).then(
      result => { if (current) setData(result); },
      error => { if (current) setData({ ok: false, message: message(error) }); },
    );
    return () => { current = false; };
  }, [engine, tableId, row, start]);

  const next = data?.ok ? data.next : null;
  return (
    <Modal title={g.details} wide onClose={onClose} footer={
      <button type="button" className="btn primary" onClick={onClose}>{msg.common.close}</button>
    }>
      {!data ? <div role="status">…</div> : !data.ok ? <div role="alert">{data.message}</div> : (
        <div className="group-preview group-details">
          <div className="group-heading">
            <span>{data.source}</span>
            {(start > 0 || next !== null) && <>
              <button type="button" className="btn" disabled={!start}
                onClick={() => setPages(pages.slice(0, -1))}>{g.previousPage}</button>
              <span aria-live="polite">{pages.length}</span>
              <button type="button" className="btn" disabled={next === null}
                onClick={() => next !== null && setPages([...pages, next])}>{g.nextPage}</button>
            </>}
          </div>
          <div ref={scroller} tabIndex={0} role="region" aria-label={data.source}>
            <table>
              <thead><tr><th scope="col">#</th>{data.headers.map((name, col) => <th key={col} scope="col">{name}</th>)}</tr></thead>
              <tbody>{data.rows.map(r => (
                <tr key={r.number}>
                  <th scope="row">{r.number}</th>
                  {r.values.map((text, col) => <td key={col} title={text}>{text}</td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
