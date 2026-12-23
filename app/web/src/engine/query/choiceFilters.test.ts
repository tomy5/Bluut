import { expect, it } from "vitest";
import { createEngine } from "../handler";
import { ZipReader } from "../io/zip";
import { rewriteManifest } from "../../../tests/unit/engine/bluutFixtures";
import type { EngineRequestBody, EngineResultMap } from "../../shared/protocol";

async function branches(grouped = false) {
  const engine = createEngine();
  let id = 0;
  async function send<T extends EngineRequestBody["type"]>(body: Extract<EngineRequestBody, { type: T }>): Promise<EngineResultMap[T]> {
    const message = await engine.handle({ ...body, id: ++id }, () => {});
    if (message.kind !== "result") throw new Error(message.kind === "error" ? message.error : message.kind);
    return message.result as EngineResultMap[T];
  }
  const file = new Blob(["支店\n" + "東京\n大阪\n".repeat(6)]);
  const opened = await send({ type: "openCsv", fileName: "支店.csv", file });
  if (!opened.ok) throw new Error(opened.message);
  const tableId = opened.activeTableId!;
  const table = () => engine.workbook.table(tableId);
  const columnId = "c1";
  const options = table().columns[0]!.meta.options;
  expect(options.map(o => o.label)).toEqual(["東京", "大阪"]);
  const values = [{ columnId, condition: { kind: "values" as const, values: ["大阪"], empty: false } }];
  const preset = { name: "関西", filters: grouped ? [] : values, groups: grouped ? [values, [{ columnId, condition: { kind: "empty" as const } }]] : [] };
  await send({ type: "setSavedFilters", tableId, savedFilters: [preset] });
  const apply = () => send({ type: "applyFilter", tableId, ...table().savedFilters[0]! });
  const change = (next: typeof options) => send({ type: "updateColumn", tableId, columnId, changes: { options: next } });
  const rename = () => change(options.map(o => o.label === "大阪" ? { ...o, label: "大阪店" } : o));
  const save = async () => {
    const result = await send({ type: "saveFile" });
    if (!result.ok) throw new Error(result.message);
    return result.file;
  };
  const reopen = async (file: Blob) => expect(await send({ type: "openFile", fileName: "支店.bluut", file })).toMatchObject({ ok: true });
  return { tableId, columnId, table, send, options, apply, change, rename, save, reopen };
}

it.each([false, true])("選択肢の改名と取り消しで表示中と保存済みの条件を追従させる（または %s）", async grouped => {
  const { tableId, table, send, apply, rename, save, reopen } = await branches(grouped);
  expect(await apply()).toMatchObject({ ok: true });
  await rename();
  const check = async (label: string) => {
    const filters = grouped ? table().groups[0] : table().filters;
    expect(filters![0]!.condition).toMatchObject({ values: [label] });
    expect(await send({ type: "reapplyFilter", tableId })).toMatchObject({ ok: true });
    expect(table().viewCount()).toBe(6);
    expect(table().filterName).toBe("関西");
    expect(await apply()).toMatchObject({ ok: true });
    expect(table().viewCount()).toBe(6);
  };
  await check("大阪店");
  await send({ type: "undo" });
  await check("大阪");
  await send({ type: "redo" });
  await check("大阪店");
  await reopen(await save());
  expect(await apply()).toMatchObject({ ok: true });
  expect(table().viewCount()).toBe(6);
});

it("削除した選択肢のIDと名前を再利用しても適用しない。型変更後も理由を表示する", async () => {
  const { tableId, columnId, table, send, options, apply, change } = await branches();
  await change(options.slice(0, 1));
  await change(options);
  expect(await apply()).toMatchObject({ ok: false, message: expect.stringContaining("大阪") });
  expect(table().viewCount()).toBe(12);
  await send({ type: "undo" });
  await send({ type: "undo" });
  await send({ type: "changeType", tableId, columnId, columnType: "text" });
  expect(await apply()).toMatchObject({ ok: false, message: expect.stringContaining("テキスト") });
  await send({ type: "undo" });
  expect(await apply()).toMatchObject({ ok: true });
  expect(table().viewCount()).toBe(6);
});

it("名前だけを持つ旧形式の保存条件も、読み込み後の改名に追従する", async () => {
  const { table, apply, rename, save, reopen } = await branches();
  const old = await rewriteManifest(await ZipReader.open(await save()), m => {
    m.tables[0]!.savedFilters![0]!.filters[0]!.condition = { kind: "values", values: ["大阪"], empty: false };
  });
  await reopen(old);
  await rename();
  expect(await apply()).toMatchObject({ ok: true });
  expect(table().viewCount()).toBe(6);
});

it("旧形式に不明な選択肢があれば部分適用しない", async () => {
  const { table, apply, save, reopen } = await branches();
  const old = await rewriteManifest(await ZipReader.open(await save()), m => {
    m.tables[0]!.savedFilters![0]!.filters[0]!.condition = { kind: "values", values: ["東京", "不明"], empty: false };
  });
  await reopen(old);
  expect(await apply()).toMatchObject({ ok: false, message: expect.stringContaining("不明") });
  expect(table().viewCount()).toBe(12);
});
