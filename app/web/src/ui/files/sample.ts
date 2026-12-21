// 紹介ページの「アプリで開く」で、試し用のデータを開く（ディスカッション #68）。
// 紹介ページは、アプリのアドレスに ?sample=名前 を付けて新しいタブで開く。アプリは、下の一覧にある名前のときだけ、
// アプリと同じ場所の samples/ からファイルを取ってきて、ドロップしたファイルと同じように開く。
// URL にファイルの場所をそのまま書けるようにはしない（ほかの人が作ったリンクで、思わぬファイルを開かせないため）。

/** ?sample= に書ける名前 → 公開の場所の samples/ からの場所（vite.config.ts の INTRO_SAMPLES で写したもの） */
export const SAMPLES = {
  sales: "01_売上_基本.csv",
  "sales-100k": "large/売上_10万行.csv",
  formulas: "15_数式.bluut",
  health: "24_データの健康診断.bluut",
  "long-text": "14_長い文章.csv",
} as const;
export type SampleName = keyof typeof SAMPLES;

/** アドレスの ?sample= を読んだ結果 */
export type SampleParam = {
  /** 開くサンプルの、アプリの場所からの相対パス。?sample= がないか、一覧にない名前なら null */
  path: string | null;
  /** ?sample= を消したアドレス。?sample= がなければ null（アドレスを書き換えなくてよい） */
  cleaned: string | null;
};

/**
 * アドレスの ?sample= を読む。?sample= があれば、一覧にない名前でも、アドレスからは消す
 * （消さないと、読み込み直しや「新規」で、同じサンプルがまた開くため。「新規」は今のアドレスで新しいタブを開く）
 */
export function readSampleParam(href: string): SampleParam {
  const url = new URL(href);
  if (!url.searchParams.has("sample")) return { path: null, cleaned: null };
  const name = url.searchParams.get("sample") ?? "";
  // ほかの部分（?debug・?lang=en など）は書いてあったとおりに残す。URLSearchParams で書き直すと、?debug が ?debug= になる
  const rest = url.search
    .slice(1)
    .split("&")
    .filter((part) => part !== "" && new URLSearchParams(part).keys().next().value !== "sample");
  const search = rest.length > 0 ? `?${rest.join("&")}` : "";
  const file = Object.hasOwn(SAMPLES, name) ? SAMPLES[name as SampleName] : undefined;
  return { path: file === undefined ? null : `samples/${file}`, cleaned: url.pathname + search + url.hash };
}

/** サンプルのファイル名（場所の最後の部分） */
export function sampleFileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * サンプルを取ってくる。取ってこられなければ null（社内に置いたアプリにサンプルがないときなど）。
 * 進み具合は、大きさが分かるときだけ total に入れる（圧縮して送られると、受け取った量と合わないので 0 にする）
 */
export async function fetchSample(
  path: string,
  base: string,
  onProgress: (loaded: number, total: number) => void,
  fetcher: typeof fetch = fetch,
): Promise<File | null> {
  let response: Response;
  try {
    response = await fetcher(new URL(path, base));
  } catch {
    return null;
  }
  if (!response.ok || !response.body || response.headers.get("content-type")?.startsWith("text/html")) return null;
  const length = Number(response.headers.get("content-length") ?? 0);
  const total = response.headers.get("content-encoding") || !Number.isFinite(length) ? 0 : length;
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value as Uint8Array<ArrayBuffer>);
      loaded += value.byteLength;
      onProgress(loaded, total);
    }
  } catch {
    return null;
  }
  return new File(chunks, sampleFileName(path));
}
