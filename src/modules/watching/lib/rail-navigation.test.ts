import { describe, expect, it } from "vitest";
import { railGeometry } from "./rail-navigation";
describe("card-aligned rail geometry", () => {
  it.each([358,736,640,920])("keeps episode targets on full cards at viewport %s", viewport => {
    const offsets=Array.from({length:12},(_,i)=>i*276);
    const g=railGeometry(offsets,264,viewport,16);
    expect(g.targets[0]).toBe(0);
    expect(g.targets.slice(0,-1).every(t=>offsets.includes(t))).toBe(true);
    expect(g.targets.at(-1)).toBe(offsets.at(-1)!+264-(viewport-32));
    expect(g.page).toBeGreaterThanOrEqual(1);
  });
  it("does not invent overflow for short rails", () => {
    expect(railGeometry([0,156],144,900,6)).toMatchObject({targets:[0]});
  });
});

it("ends a 65percent list rail on the last card's right edge without a spacer",()=>{
  const g=railGeometry([0,207],195,300,0);
  expect(g.targets).toEqual([0,102]);
});

it.each([3,5])("advances all %s visible responsive cards despite subpixel layout rounding", count => {
  for (let usable = 650; usable <= 1500; usable++) {
    // Browser layout quantizes fractional widths to 1/64 CSS pixel.
    const width = Math.floor((usable - (count - 1) * 16) / count * 64) / 64;
    const offsets = Array.from({length: 20}, (_, i) => i * (width + 16));
    const g = railGeometry(offsets, width, usable + 48, 24);
    expect(g.page).toBe(count);
    expect(g.targets[g.page]).toBe(offsets[count]);
  }
});

it("does not count the genuinely partial next card as fully visible", () => {
  expect(railGeometry(Array.from({length:12},(_,i)=>i*276),264,920,16).page).toBe(3);
});