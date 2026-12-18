import { describe, expect, it, vi } from "vitest";
import { RowCache, type FetchRows, type RowBlock } from "./rowCache";

/** 取得要求と応答を記録し、時計を進めず実際に依頼された分の完了を待つ。 */
function fakeFetch(load: FetchRows = async (start, count) => ({
  columns: [Array.from({ length: count }, (_, i) => `r${start + i}`)],
})) {
  const calls: number[] = [];
  const pending: Promise<RowBlock>[] = [];
  const fetch: FetchRows = (start, count) => {
    calls.push(start);
    const response = load(start, count);
    pending.push(response);
    return response;
  };
  return Object.assign(fetch, { calls, done: () => Promise.allSettled(pending.splice(0)) });
}

describe("RowCache", () => {
  it("見える範囲と前後1ブロックを取得し、取得できたら知らせる", async () => {
    const fetch = fakeFetch();
    const onLoaded = vi.fn();
    const cache = new RowCache(fetch, onLoaded, 10);
    cache.prefetch(25, 35, 1000);
    expect(fetch.calls).toEqual([10, 20, 30, 40]);
    expect(cache.getCell(25, 0)).toBeUndefined();
    await fetch.done();
    expect(cache.getCell(25, 0)).toBe("r25");
    expect(cache.getCell(49, 0)).toBe("r49");
    expect(onLoaded).toHaveBeenCalledTimes(4);
  });

  it("取得中や取得済みのブロックは、もう一度取りに行かない", async () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 5, 1000);
    cache.prefetch(0, 5, 1000);
    await fetch.done();
    cache.prefetch(0, 5, 1000);
    expect(fetch.calls).toEqual([0, 10]);
  });

  it("表の末尾を超えるブロックは取りに行かない", () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(95, 100, 100);
    expect(fetch.calls).toEqual([80, 90]);
  });

  it("上限を超えたら、最近使っていないブロックから捨てる", async () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10, 3);
    cache.prefetch(0, 1, 1000); // ブロック 0, 1
    await fetch.done();
    cache.prefetch(100, 101, 1000); // ブロック 9, 10, 11
    await fetch.done();
    expect(cache.size).toBe(3);
    expect(cache.getCell(0, 0)).toBeUndefined();
    expect(cache.getCell(100, 0)).toBe("r100");
  });

  it("切り替える前に依頼した取得の結果は捨てる", async () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 1000);
    const other = fakeFetch(async (_, count) => ({ columns: [Array.from({ length: count }, () => "別")] }));
    cache.reset(other);
    await fetch.done();
    expect(cache.getCell(0, 0)).toBeUndefined();
    cache.prefetch(0, 1, 1000);
    await other.done();
    expect(cache.getCell(0, 0)).toBe("別");
  });

  it("取得に失敗したブロックは、次の prefetch でもう一度取りに行く", async () => {
    let fail = true;
    const fetch = fakeFetch(async (_, count) => {
      if (fail) throw new Error("失敗");
      return { columns: [Array.from({ length: count }, () => "ok")] };
    });
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 5);
    await fetch.done();
    fail = false;
    cache.prefetch(0, 1, 5);
    await fetch.done();
    expect(fetch.calls).toEqual([0, 0]);
    expect(cache.getCell(0, 0)).toBe("ok");
  });

  it("値が変わったら取り直し、届くまでは古い値を見せる", async () => {
    let version = "古い";
    const fetch = fakeFetch(async (_, count) => {
      return { columns: [Array.from({ length: count }, () => version)] };
    });
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 5);
    await fetch.done();
    version = "新しい";
    cache.invalidate();
    expect(cache.getCell(0, 0)).toBe("古い");
    cache.prefetch(0, 1, 5);
    expect(cache.getCell(0, 0)).toBe("古い");
    await fetch.done();
    expect(cache.getCell(0, 0)).toBe("新しい");
    expect(fetch.calls).toEqual([0, 0]);
  });

  it.each(["古い応答が先", "新しい応答が先"])("取り直し前の応答が新しい値を上書きしない：%s", async (order) => {
    let sendOld!: (v: RowBlock) => void;
    let sendNew!: (v: RowBlock) => void;
    const old = new Promise<RowBlock>((resolve) => (sendOld = resolve));
    const current = new Promise<RowBlock>((resolve) => (sendNew = resolve));
    const onLoaded = vi.fn();
    const fetch = vi.fn<FetchRows>().mockReturnValueOnce(old).mockReturnValueOnce(current);
    const cache = new RowCache(fetch, onLoaded, 10);
    cache.prefetch(0, 1, 5);
    cache.invalidate();
    cache.prefetch(0, 1, 5);
    if (order === "古い応答が先") {
      sendOld({ columns: [["編集前"]] });
      await old;
      expect(cache.getCell(0, 0)).toBeUndefined();
    }
    sendNew({ columns: [["編集後"]] });
    await current;
    if (order === "新しい応答が先") {
      sendOld({ columns: [["編集前"]] });
      await old;
    }
    expect(cache.getCell(0, 0)).toBe("編集後");
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it("絞り込み前の行番号と計算エラーは、再取得した値と一緒に更新する", async () => {
    const first = { columns: [["A"], [""]], rowNumbers: [52], errors: [{ col: 1, messages: ["ゼロ除算"] }] };
    const second = { columns: [["A"], ["5"]] };
    const fetch = fakeFetch(vi.fn<FetchRows>().mockResolvedValueOnce(first).mockResolvedValueOnce(second));
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 1);
    await fetch.done();
    expect(cache.getRowNumber(0)).toBe(52);
    expect(cache.getError(0, 0)).toBeNull();
    expect(cache.getError(0, 1)).toBe("ゼロ除算");
    cache.invalidate();
    cache.prefetch(0, 1, 1);
    expect(cache.getError(0, 1)).toBe("ゼロ除算");
    await fetch.done();
    expect(cache.getCell(0, 1)).toBe("5");
    expect(cache.getError(0, 1)).toBeNull();
    expect(cache.getRowNumber(0)).toBeUndefined();
  });

  it("隠す列ごとの「上と同じ値か」を、値と一緒に取り置く（届く前と、付いていないときは隠さない）", async () => {
    // 隠す列が2つ。0番目は偶数の行、1番目は3の倍数の行が上と同じ
    const fetch = fakeFetch(async (start, count) => ({
      columns: [Array.from({ length: count }, () => "x")],
      repeats: [
        Uint8Array.from({ length: count }, (_, i) => ((start + i) % 2 === 0 ? 1 : 0)),
        Uint8Array.from({ length: count }, (_, i) => ((start + i) % 3 === 0 ? 1 : 0)),
      ],
    }));
    const cache = new RowCache(fetch, () => {}, 10);
    expect(cache.isRepeat(4, 0)).toBe(false);
    cache.prefetch(0, 10, 100);
    await fetch.done();
    expect([4, 3, 6].map((r) => [cache.isRepeat(r, 0), cache.isRepeat(r, 1)])).toEqual([
      [true, false],
      [false, true],
      [true, true],
    ]);
    const other = fakeFetch(async (_, count) => ({ columns: [Array.from({ length: count }, () => "y")] }));
    cache.reset(other);
    cache.prefetch(0, 10, 100);
    await other.done();
    expect(cache.isRepeat(4, 0)).toBe(false);
  });
});
