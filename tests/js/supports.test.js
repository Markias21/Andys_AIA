import assert from "node:assert/strict";
import test from "node:test";

import { supportLines, trendLines } from "../../public/supports.js";

/** 100과 120 사이를 20일마다 오가는 가격. 하루의 고가와 저가는 종가에서 0.5씩 떨어져 있다. */
const wave = (length) => {
  const close = Array.from({ length }, (_, index) => 100 + Math.abs(10 - (index % 20)) * 2);
  return { close, high: close.map((value) => value + 0.5), low: close.map((value) => value - 0.5) };
};

test("되풀이해 방향을 바꾼 가격에 선을 긋는다", () => {
  const lines = supportLines(wave(206)); // 마지막 종가는 110
  assert.deepEqual(lines.map(({ price, isSupport }) => [price, isSupport]), [[120.5, false], [99.5, true]]);
  assert.ok(lines.every(({ touches }) => touches >= 9));
});

test("아직 확인되지 않은 최근의 고점은 쓰지 않는다", () => {
  const bars = wave(206);
  const spike = { ...bars, high: bars.high.with(-3, 300) };
  assert.deepEqual(supportLines(spike).map(({ price }) => price), [120.5, 99.5]);
});

test("한 방향으로만 움직이거나 자료가 짧으면 선이 없다", () => {
  const close = Array.from({ length: 200 }, (_, index) => 100 + index);
  assert.deepEqual(supportLines({ close, high: close, low: close }), []);
  assert.deepEqual(supportLines(wave(20)), []);
});

/* ── 추세선 ─────────────────────────────────────────────────── */

/** 20일마다 오르내리면서 하루에 0.2씩 오르는 가격. */
const rising = (length) => {
  const { close } = wave(length);
  const moved = close.map((value, index) => value + index * 0.2);
  return { close: moved, high: moved.map((value) => value + 0.5), low: moved.map((value) => value - 0.5) };
};
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

test("고점끼리, 저점끼리 이은 대각선을 찾는다", () => {
  const [top, bottom] = trendLines(rising(206));
  assert.deepEqual([top.isLow, bottom.isLow, top.isConfirmed, bottom.isConfirmed], [false, true, true, true]);
  for (const { slope } of [top, bottom]) near(slope, 0.2);
  near(top.values.at(-1), 120.5 + 205 * 0.2);
  near(bottom.values.at(-1), 99.5 + 205 * 0.2);
  assert.equal(bottom.values.length, 206);
  assert.equal(bottom.values[9], null); // 첫 저점은 10일째다
  assert.equal(bottom.touches.findIndex((price) => price !== null), 10);
});

test("종가가 뚫고 지나간 선은 쓰지 않는다", () => {
  const bars = rising(206);
  const { values } = trendLines(bars)[1];
  const close = bars.close.with(-1, values.at(-1) - 5);
  assert.notEqual(trendLines({ ...bars, close })[1]?.values.at(-1), values.at(-1));
});

test("1년보다 오래된 점과 아직 확인되지 않은 점은 잇지 않는다", () => {
  const bars = rising(400);
  const [, bottom] = trendLines({ ...bars, low: bars.low.with(-3, 100) });
  const touched = bottom.touches.flatMap((price, index) => (price === null ? [] : [index]));
  assert.ok(touched[0] >= 400 - 252 && touched.at(-1) <= 400 - 6);
  assert.deepEqual(trendLines(wave(20)), []);
});
