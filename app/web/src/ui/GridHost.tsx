import { useEffect, useRef } from "react";
import type { TableInfo } from "../shared/protocol";
import { GridView } from "../grid/GridView";
import type { FrameInfo, GridActions, HealthDots } from "../grid/gridTypes";

type Props = {
  table: TableInfo | null;
  /** 行と列を入れ替えて表示する（読み取りのみ） */
  transposed?: boolean;
  activeBands: boolean;
  healthDots: HealthDots;
  actions: GridActions;
  onFrame?: (info: FrameInfo, table: TableInfo | null) => void;
  onReady?: (grid: GridView | null) => void;
};

/** Canvas グリッドを React の画面に置くための薄い入れ物。描画と操作は GridView に任せる */
export function GridHost({ table, transposed = false, activeBands, healthDots, actions, onFrame, onReady }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<GridView | null>(null);
  const tableRef = useRef(table);
  const onFrameRef = useRef(onFrame);
  const actionsRef = useRef(actions);
  tableRef.current = table;
  onFrameRef.current = onFrame;
  actionsRef.current = actions;

  useEffect(() => {
    // GridView は一度だけ作るので、いつも最新の操作を呼ぶ入れ物を渡す
    const latest = () => actionsRef.current;
    const proxy: GridActions = {
      fetchRows: (...a) => latest().fetchRows(...a),
      getEditText: (...a) => latest().getEditText(...a),
      setCell: (...a) => latest().setCell(...a),
      clearCells: (...a) => latest().clearCells(...a),
      copyCells: (...a) => latest().copyCells(...a),
      pasteCells: (...a) => latest().pasteCells(...a),
      resizeColumn: (...a) => latest().resizeColumn(...a),
      fitColumns: (ids) => latest().fitColumns?.(ids),
      undo: () => latest().undo(),
      redo: () => latest().redo(),
      selectionChanged: (s) => latest().selectionChanged?.(s),
      headerClicked: (c) => latest().headerClicked?.(c),
      renameHeader: (c, text) => latest().renameHeader?.(c, text),
      filterClicked: (c) => latest().filterClicked?.(c),
      typeIconClicked: (c) => latest().typeIconClicked?.(c),
      moveColumns: (t, start, count, to) => latest().moveColumns?.(t, start, count, to),
      checkColumn: (col) => latest().checkColumn?.(col),
      contextMenu: (menu) => latest().contextMenu?.(menu),
      zoomChanged: (z) => latest().zoomChanged?.(z),
      editInTextPanel: (d) => latest().editInTextPanel?.(d),
      groupDetails: (tableId, row) => latest().groupDetails?.(tableId, row),
      readOnlyBlocked: () => latest().readOnlyBlocked?.(),
      formulaBlocked: (name) => latest().formulaBlocked?.(name),
      fillDown: (t, range) => latest().fillDown?.(t, range),
      append: (t, type, at) => latest().append?.(t, type, at),
      summaryClicked: (c) => latest().summaryClicked?.(c),
      formulaConstants: () => latest().formulaConstants?.() ?? [],
      formulaTables: () => latest().formulaTables?.() ?? [],
      functionSignatures: () => latest().functionSignatures?.() ?? [],
    };
    const grid = new GridView(containerRef.current!, proxy);
    gridRef.current = grid;
    const off = grid.onFrame((info) => onFrameRef.current?.(info, tableRef.current));
    grid.setTable(tableRef.current);
    onReady?.(grid);
    return () => {
      off();
      onReady?.(null);
      grid.destroy();
      gridRef.current = null;
    };
    // GridView は一度だけ作る。テーブルの切り替えは下の effect で行う
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    gridRef.current?.setTable(table);
  }, [table]);

  useEffect(() => {
    gridRef.current?.setTransposed(transposed);
  }, [transposed]);

  useEffect(() => {
    gridRef.current?.setActiveBands(activeBands);
  }, [activeBands]);

  useEffect(() => {
    gridRef.current?.setHealthDots(healthDots);
  }, [healthDots]);

  return <div ref={containerRef} className="grid-host" />;
}
