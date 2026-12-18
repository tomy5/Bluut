import { expect, type Page } from "@playwright/test";
import { waitForGridDrawn } from "../helpers";

// 手元のファイルへの保存（Chrome・Edge）。ファイルを選ぶ画面は、メモリの中の偽物のファイルに置き換える。
// window.__fs.files：名前 → 内容と最終更新の時刻。__fs.nextSave / nextOpen：次に選ぶファイルの名前（null はキャンセル）。
// __fs.savePickers：保存先を選ぶ画面に渡した設定

export type FakeFs = {
  files: Record<string, { bytes: number[]; lastModified: number }>;
  nextSave: string | null;
  nextOpen: string | null;
  openPickerId?: string;
  savePickers: { suggestedName: string; first: string }[];
  /** 次の close を、テスト側で書き込みを許可するまで保留する */
  holdWrite?: boolean;
  /** 書き込みを終えた回数 */
  writes?: number;
  /** true なら、書き込みの最後でディスクがいっぱいとして失敗する（元のファイルは変えない） */
  failWrite?: boolean;
};

type FakeWindow = typeof window & {
  __fs: FakeFs;
  __fsHandle: (name: string) => unknown;
  __finishWrite?: () => void;
  __launchConsumer?: (params: { files: unknown[] }) => void;
};

export async function installFakeFs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const fs: FakeFs = { files: {}, nextSave: null, nextOpen: null, savePickers: [] };
    (window as FakeWindow).__fs = fs;
    let clock = 1_000_000;
    const handle = (name: string) => ({
      kind: "file",
      name,
      async getFile() {
        const f = fs.files[name];
        if (!f) throw new DOMException("なし", "NotFoundError");
        return new File([new Uint8Array(f.bytes)], name, { lastModified: f.lastModified });
      },
      async queryPermission() {
        return "granted";
      },
      async createWritable() {
        let data: Blob = new Blob([]);
        return {
          async write(blob: Blob) {
            data = blob;
          },
          async close() {
            if (fs.holdWrite) {
              fs.holdWrite = false;
              await new Promise<void>((resolve) => { (window as FakeWindow).__finishWrite = resolve; });
            }
            if (fs.failWrite) throw new DOMException("いっぱい", "QuotaExceededError");
            fs.files[name] = { bytes: [...new Uint8Array(await data.arrayBuffer())], lastModified: ++clock };
            fs.writes = (fs.writes ?? 0) + 1;
          },
        };
      },
    });
    const abort = () => new DOMException("キャンセル", "AbortError");
    const w = window as unknown as Record<string, unknown>;
    // ファイルの場所を作る（インストールしたアプリでダブルクリックして開いたときのまね）
    w["__fsHandle"] = handle;
    w["showSaveFilePicker"] = async (options: { suggestedName: string; types: { accept: Record<string, string[]> }[] }) => {
      fs.savePickers.push({ suggestedName: options.suggestedName, first: Object.values(options.types[0]!.accept)[0]![0]! });
      if (fs.nextSave === null) throw abort();
      return handle(fs.nextSave);
    };
    w["showOpenFilePicker"] = async (options: { id?: string }) => {
      fs.openPickerId = options.id ?? "";
      if (fs.nextOpen === null) throw abort();
      return [handle(fs.nextOpen)];
    };
  });
}

export const fs = (page: Page) => page.evaluate(() => (window as FakeWindow).__fs);
export const setFs = (page: Page, patch: Partial<FakeFs>) =>
  page.evaluate((p) => Object.assign((window as FakeWindow).__fs, p), patch);
export const fileText = async (page: Page, name: string) => Buffer.from((await fs(page)).files[name]!.bytes).toString("utf8");

/** ほかのアプリ（マクロなど）で書き換えたことにする（内容を置き換え、最終更新の時刻を進める） */
export const changeOutside = (page: Page, name: string, bytes: number[]) =>
  page.evaluate(
    ({ name, bytes }) => {
      const fs = (window as FakeWindow).__fs;
      fs.files[name] = { bytes, lastModified: fs.files[name]!.lastModified + 1000 };
    },
    { name, bytes },
  );

/** 保存中の操作は、実際にデータを受け取って close に入ったところで行う。 */
export async function waitForWrite(page: Page) {
  await expect.poll(() => page.evaluate(() => !!(window as FakeWindow).__finishWrite)).toBe(true);
}

export async function finishWrite(page: Page) {
  await page.evaluate(() => {
    const w = window as FakeWindow;
    const finish = w.__finishWrite;
    if (!finish) throw new Error("保留中の書き込みがありません");
    delete w.__finishWrite;
    finish();
  });
}

/** インストールしたアプリの起動時に、ファイルを launchQueue 経由で渡す。 */
export async function launchFile(page: Page, name: string, file: FakeFs["files"][string]) {
  await page.addInitScript(() => {
    Object.defineProperty(window, "launchQueue", {
      configurable: true,
      value: { setConsumer: (c: NonNullable<FakeWindow["__launchConsumer"]>) => { (window as FakeWindow).__launchConsumer = c; } },
    });
  });
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect.poll(() => page.evaluate(() => typeof (window as FakeWindow).__launchConsumer)).toBe("function");
  await page.evaluate(({ name, file }) => {
    const w = window as FakeWindow;
    w.__fs.files[name] = file;
    w.__launchConsumer!({ files: [w.__fsHandle(name)] });
  }, { name, file });
  await expect(page.getByText(`「${name}」を開きました`)).toBeVisible();
  await expect(page.getByTestId("save-target")).toHaveText(name);
  await waitForGridDrawn(page);
}
