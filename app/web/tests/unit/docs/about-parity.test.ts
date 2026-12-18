import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSampleParam } from "../../../src/app/files/sample";

// 紹介ページは日本語版（site/about/index.html）が元。英語版（site/about/en/index.html）は訳で、作りと数字を日本語版に合わせる。
// 訳の文は比べられないので、ずれやすいもの（節と見出しの並び・項目の数・写真と動画・数字）だけを比べる。
// 落ちたら、日本語版に合わせて英語版を直す（英語版だけを直したのなら、日本語版にも同じ変更を入れる）

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ja = read("../../../../../site/about/index.html");
const en = read("../../../../../site/about/en/index.html");

/** 節（<section>）ごとの、要素の数 */
const TAGS = ["h2", "h3", "p", "li", "img", "a", "video", "source", "table", "tr", "code", "kbd", "strong", "dl", "dt", "figure"];
function shape(html: string): Record<string, number>[] {
  return html
    .split("<section")
    .slice(1)
    .map((s) => Object.fromEntries(TAGS.map((tag) => [tag, s.match(new RegExp(`<${tag}[\\s>]`, "g"))?.length ?? 0])));
}

/** id の並び */
const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);

/** 写真・動画のファイル名（場所の深さと、動画の -ja・-en の違いは見ない） */
const media = (html: string) =>
  [...html.matchAll(/(?:src|poster)="([^"]+)"/g)]
    .map((m) => m[1]!.split("/").pop()!.replace(/-(ja|en)\.(mp4|jpg)$/, ".$2"))
    .sort();

/** 本文の数字（10以上か小数のもの。「100万」と「1,000,000」は同じ数とみなす） */
function numbers(html: string): string[] {
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ");
  const out = new Set<string>();
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?(万)?/g)) {
    const digits = m[0].replace("万", "").replace(/,/g, "");
    const value = Number(digits) * (m[1] ? 10000 : 1);
    if (value >= 10 || digits.includes(".")) out.add(String(value));
  }
  return [...out].sort((a, b) => Number(a) - Number(b));
}

describe("紹介ページの日本語版と英語版が揃っている（日本語版が元）", () => {
  it("節ごとの見出し・段落・項目・写真・リンクの数が同じ", () => {
    expect(shape(en)).toEqual(shape(ja));
  });

  it("id の並びが同じ", () => {
    expect(ids(en)).toEqual(ids(ja));
  });

  it("同じ写真と動画を使っている", () => {
    expect(media(en)).toEqual(media(ja));
  });

  it.each([["日本語", ja], ["英語", en]] as const)("%s版の「アプリで開く」とダウンロードは同じ4つの公開ファイルを指す", (_, html) => {
    const base = "https://tomy5.github.io/bluut/";
    const links = Array.from(html.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>/g), (m) => m[1]!);
    const open = links.filter((href) => href.startsWith(base + "?sample="));
    const download = links.filter((href) => href.startsWith(base + "samples/")).map(decodeURI);
    expect(open.map((href) => new URL(href).searchParams.get("sample")).sort()).toEqual(["formulas", "long-text", "sales", "sales-100k"]);
    expect(download).toEqual(open.map((href) => base + readSampleParam(href).path));
  });

  it("性能などの数字が同じ", () => {
    expect(numbers(en)).toEqual(numbers(ja));
  });
});
