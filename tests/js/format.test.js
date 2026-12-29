import assert from "node:assert/strict";
import test from "node:test";

import { shareOf } from "../../public/format.js";

test("투자 금액은 정수로 내림해 계산한다", () => {
  assert.equal(shareOf("10,000,000", 21), "2,100,000원");
  assert.equal(shareOf("99", 33), "32원");
  assert.equal(shareOf("9007199254740993", 100), "9,007,199,254,740,993원");
});

test("숫자가 아니면 계산하지 않는다", () => {
  for (const text of ["", "천만", "-100", "1.5"]) assert.equal(shareOf(text, 21), null);
});
