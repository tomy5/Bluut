const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createFiles } = require("./files.cjs");

for (const phase of ["open", "writeFile", "sync", "rename"]) {
  test(`保存中の ${phase} 失敗で原本を保護し、一時ファイルとロックを残さず再試行できる`, async t => {
    const dir = await fs.mkdtemp(join(tmpdir(), "bluut-failure-"));
    const files = createFiles();
    t.after(async () => {
      try {
        await files.dispose();
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
    const name = "原本.bluut";
    const path = join(dir, name);
    await fs.writeFile(path, "保存前");
    const { id } = await files.grant(path);
    const error = Object.assign(new Error(phase), { code: "EIO" });
    const fail = async () => { throw error; };
    if (phase === "open" || phase === "rename") {
      t.mock.method(fs, phase, fail, { times: 1 });
    } else {
      const open = fs.open;
      t.mock.method(fs, "open", async (...args) => {
        const handle = await open(...args);
        if (phase === "writeFile") {
          // 途中まで書けた一時ファイルも保存先に反映してはいけない。
          t.mock.method(handle, "writeFile", async data => {
            await handle.write(data.subarray(0, 1));
            throw error;
          });
        } else {
          t.mock.method(handle, "sync", fail);
        }
        return handle;
      }, { times: 1 });
    }
    const save = async () => {
      await files.begin(id);
      await files.append(id, Buffer.from("保存後"));
      await files.finish(id);
    };
    await assert.rejects(save(), cause => cause === error);
    await assert.rejects(files.finish(id));
    assert.equal(await fs.readFile(path, "utf8"), "保存前");
    assert.deepEqual(await fs.readdir(dir), [name]);
    await save();
    assert.equal(await fs.readFile(path, "utf8"), "保存後");
    assert.deepEqual(await fs.readdir(dir), [name]);
  });
}
