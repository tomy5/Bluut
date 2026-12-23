import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("Windows の ICO は各解像度の PNG を含み、16px は Mac と同じ専用画像を使う", () => {
  const ico = readFileSync("../desktop/icon.ico");
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  expect(ico.readUInt32LE(0)).toBe(0x00010000);
  expect(ico.readUInt16LE(4)).toBe(sizes.length);
  for (const [index, size] of sizes.entries()) {
    const entry = 6 + index * 16;
    // ICO の幅・高さは 0 が 256px を表す。
    expect(ico[entry] || 256).toBe(size);
    expect(ico[entry + 1] || 256).toBe(size);
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    const png = ico.subarray(offset, offset + length);
    expect(png.length).toBe(length);
    expect(png.toString("ascii", 1, 4)).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(size);
    expect(png.readUInt32BE(20)).toBe(size);
    if (size === 16) expect(png).toEqual(readFileSync("../desktop/icon-16.png"));
  }
});
