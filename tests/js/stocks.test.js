import assert from "node:assert/strict";
import test from "node:test";

import { findIndustries, industryName } from "../../public/industries.js";
import { selectStocks } from "../../public/stocks.js";

const stock = (symbol, market_cap, revenue_growth, operating_margin, industry = "Semiconductors", sector = "Technology") => ({
  symbol, market_cap, revenue_growth, operating_margin, industry, sector,
});
const stocks = [
  stock("A", 100, 0.1, -0.2),
  stock("B", 50, null, 0.3),
  stock("C", 10, 0.9, 0.1),
  stock("D", 80, 0.5, null, "Gold", "Basic Materials"),
];
const pick = (options) =>
  selectStocks(stocks, { industry: "", minMarketCap: 0, hideLosses: false, sort: "market_cap", ...options }).map(({ symbol }) => symbol).join("");

test("값을 모르는 종목은 맨 뒤에 둔다", () => {
  assert.equal(pick({}), "ADBC");
  assert.equal(pick({ sort: "revenue_growth" }), "CDAB");
  assert.equal(pick({ sort: "operating_margin" }), "BCAD");
});

test("산업과 섹터, 시가총액, 적자로 거른다", () => {
  assert.equal(pick({ industry: "Gold" }), "D");
  assert.equal(pick({ industry: "Technology" }), "ABC");
  assert.equal(pick({ minMarketCap: 50 }), "ADB");
  assert.equal(pick({ hideLosses: true }), "DBC");
});

test("산업을 이름으로 찾는다", () => {
  assert.deepEqual(findIndustries("반도체").map(({ key }) => key), ["반도체와반도체장비", "Semiconductor Equipment & Materials", "Semiconductors"]);
  assert.deepEqual(findIndustries(" "), []);
  assert.equal(industryName("Unknown Industry"), "Unknown Industry");
});
