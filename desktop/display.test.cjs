const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDisplayState } = require("./display.cjs");

test("最後に使った画面を再起動後も選び、画面の配置変更と取り外しに追従する", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluut-display-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const primary = { id: 1, workArea: { x: 0, y: 25, width: 1200, height: 800 } };
  const other = { id: 2, workArea: { x: -1920, y: -120, width: 1920, height: 1000 } };
  const displays = [primary, other];
  const screen = { getPrimaryDisplay: () => primary, getAllDisplays: () => displays, getDisplayMatching: r => r.x < 0 ? other : primary };
  const state = createDisplayState(screen, dir);
  assert.equal(state.bounds().x, 0);
  let x = 100;
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isMinimized: () => false, isFocused: () => true, getBounds: () => ({ x }),
  });
  state.track(win);
  win.emit("focus");
  x = -1200;
  win.emit("moved");
  const reopen = () => createDisplayState(screen, dir).bounds();
  assert.equal(reopen().x, -1600);
  assert.equal(reopen().y, -36);
  other.workArea.x = 1200;
  assert.equal(reopen().x, 1520);
  displays.pop();
  assert.equal(reopen().x, 0);
  assert.equal(reopen().height, 800);
  fs.writeFileSync(path.join(dir, "last-display.json"), "{");
  assert.equal(reopen().y, 25);
});
