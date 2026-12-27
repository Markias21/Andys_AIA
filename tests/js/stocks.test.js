import assert from "node:assert/strict";
import test from "node:test";

import { findIndustries, industryName } from "../../public/industries.js";
import { rankIndustries, selectStocks, withinWindow } from "../../public/stocks.js";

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

test("산업별 상승여력은 종목이 셋 이상일 때의 중앙값이다", () => {
  const rows = [["A", 0.1], ["A", 0.9], ["A", 0.2], ["B", 0.5], ["B", 0.3], ["B", 0.7], ["B", 0.4], ["C", 9], ["C", 9], [null, 1]];
  const ranked = rankIndustries(rows.map(([industry, upside]) => ({ industry, upside })), "industry");
  assert.deepEqual(ranked.map(({ key, count }) => [key, count]), [["B", 4], ["A", 3]]);
  assert.ok(Math.abs(ranked[0].upside - 0.45) < 1e-9);
  assert.equal(ranked[1].upside, 0.2);
});

test("고른 기간에 의견을 낸 증권사가 적은 종목을 뺀다", () => {
  const rows = [{ symbol: "A", windows: { 90: { count: 1, upside: 2 }, 180: { count: 3, upside: 1 } } }, { symbol: "B", windows: { 180: { count: 1, upside: 5 } } }];
  const pickRecent = (days, firms) => withinWindow(rows, days, firms).map(({ symbol, upside }) => `${symbol}${upside}`).join("");
  assert.equal(pickRecent(90, 1), "A2");
  assert.equal(pickRecent(180, 1), "A1B5");
  assert.equal(pickRecent(180, 2), "A1");
  assert.equal(pickRecent(30, 1), "");
});
