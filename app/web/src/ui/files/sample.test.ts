import { describe, expect, it } from "vitest";
import { fetchSample, readSampleParam } from "./sample";

describe("readSampleParam", () => {
  it("?sample= の前後の言語指定、値のない ?debug、フラグメントをそのまま残す", () => {
    expect(readSampleParam("https://example.com/bluut/?lang=en&sample=sales-100k#a")).toEqual({
      path: "samples/large/売上_10万行.csv",
      cleaned: "/bluut/?lang=en#a",
    });
    expect(readSampleParam("https://example.com/bluut/?debug&sample=sales-100k&lang=en").cleaned).toBe("/bluut/?debug&lang=en");
    // 読めない % があっても止まらない
    expect(readSampleParam("https://example.com/bluut/?x=%ZZ&sample=a").cleaned).toBe("/bluut/?x=%ZZ");
  });

  it("アプリの5つのサンプルを開ける。.bluut もそのまま開く", () => {
    const path = (name: string) => readSampleParam(`https://example.com/bluut/?sample=${name}`).path;
    expect(path("health")).toBe("samples/24_データの健康診断.bluut");
    expect(path("sales")).toBe("samples/01_売上_基本.csv");
    expect(path("long-text")).toBe("samples/14_長い文章.csv");
    expect(path("formulas")).toBe("samples/15_数式.bluut");
    expect(path("sales-100k")).toBe("samples/large/売上_10万行.csv");
  });

  it("?sample= がなければ、何もしない", () => {
    expect(readSampleParam("https://example.com/bluut/?lang=en")).toEqual({ path: null, cleaned: null });
  });

  it("一覧にない名前や、場所を書いたものは開かない。?sample= はアドレスから消す", () => {
    for (const name of ["unknown", "../secret.csv", "large/売上_10万行.csv", "toString", "__proto__", ""]) {
      expect(readSampleParam(`https://example.com/bluut/?sample=${encodeURIComponent(name)}`)).toEqual({
        path: null,
        cleaned: "/bluut/",
      });
    }
  });
});

describe("fetchSample", () => {
  const base = "https://example.com/bluut/?sample=sales-100k";

  it("アプリと同じ場所から取ってきて、ファイル名を付けた File にする。大きさが分かれば進み具合に入れる", async () => {
    const urls: string[] = [];
    const progress: [number, number][] = [];
    const fetcher = (async (url: URL) => {
      urls.push(url.href);
      return new Response("a,b\n1,2\n", { headers: { "content-length": "8" } });
    }) as typeof fetch;
    const file = await fetchSample("samples/large/売上_10万行.csv", base, (l, t) => progress.push([l, t]), fetcher);
    expect(urls).toEqual(["https://example.com/bluut/samples/large/%E5%A3%B2%E4%B8%8A_10%E4%B8%87%E8%A1%8C.csv"]);
    expect(file?.name).toBe("売上_10万行.csv");
    expect(await file?.text()).toBe("a,b\n1,2\n");
    expect(progress.at(-1)).toEqual([8, 8]);
  });

  it("圧縮して送られたときは、大きさを進み具合に入れない", async () => {
    const progress: [number, number][] = [];
    const fetcher = (async () =>
      new Response("a\n", { headers: { "content-length": "1", "content-encoding": "gzip" } })) as unknown as typeof fetch;
    await fetchSample("samples/x.csv", base, (l, t) => progress.push([l, t]), fetcher);
    expect(progress.at(-1)).toEqual([2, 0]);
  });

  it("見つからない・通信できないときは null を返す", async () => {
    const notFound = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await fetchSample("samples/x.csv", base, () => {}, notFound)).toBeNull();
    expect(await fetchSample("samples/x.csv", base, () => {}, offline)).toBeNull();
  });
});
