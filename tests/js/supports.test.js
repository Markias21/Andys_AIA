import assert from "node:assert/strict";
import test from "node:test";

import { supportLines } from "../../public/supports.js";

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
