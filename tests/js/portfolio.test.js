import assert from "node:assert/strict";
import test from "node:test";

import { compare, dec, divideDown, multiply } from "../../public/decimal.js";
import { buildPortfolio, isSameStock, profitOf, ratesOf, riskOf, roomFor, shareOfTotal, trade, usSymbol, weightsBy } from "../../public/portfolio.js";

const rates = ratesOf([{ currency: "USD", price: "1400.5", unit: "1" }, { currency: "JPY", price: "950", unit: "100" }]);
const account = (id, more = {}) => ({ id, name: `계좌${id}`, account_tail: null, synced_at: null, sync_error: null, ...more });
const row = (more) => ({ account_id: 1, kind: "security", name: "가", symbol: "005930", currency: "KRW", quantity: "10", price: "100", price_updated_at: null, average_cost: "80", ...more });
const cash = (quantity, currency = "KRW") => row({ kind: "cash", name: currency, symbol: "", currency, quantity, price: "1", average_cost: null });
const equal = (actual, expected) => assert.equal(compare(actual, expected), 0);

test("십진수는 부동소수점의 오차가 없다", () => {
  equal(multiply("0.1", "3"), "0.3");
  equal(divideDown("10", "3", 2), "3.33");
  assert.throws(() => dec("1e5"));
  equal(rates.get("JPY"), "9.5");
});

test("여러 계좌의 같은 종목을 합치고 외화는 원화로 바꾼다", () => {
  const { stocks, cash: money, total } = buildPortfolio(
    { accounts: [account(1), account(2)], holdings: [row(), row({ account_id: 2, quantity: "30", average_cost: "120" }), row({ name: "A", symbol: "AAPL.O", currency: "USD", quantity: "0.5", price: "200" }), row({ name: "다 판 종목", symbol: "000660", quantity: "0" }), cash("1000"), cash("100", "JPY")], trades: [] },
    rates,
  );
  assert.deepEqual(stocks.map(({ name }) => name), ["A", "가"]);
  equal(stocks[0].value, "140050");
  equal(stocks[1].value, "4000");
  assert.ok(Math.abs(profitOf(stocks[1]) - (4000 / 4400 - 1)) < 1e-12);
  equal(money, "1950");
  equal(total, "146000");
});

test("모르는 값이 있으면 합계를 만들지 않는다", () => {
  const noRate = buildPortfolio({ accounts: [account(1)], holdings: [row({ currency: "EUR" }), cash("10")], trades: [] }, rates);
  assert.equal(noRate.total, null);
  assert.deepEqual(noRate.missingCurrencies, ["EUR"]);
  assert.equal(shareOfTotal(noRate.cash, noRate.total), null);
  const unread = buildPortfolio({ accounts: [account(1), account(2, { account_tail: "0000" })], holdings: [cash("10")], trades: [] }, rates);
  assert.equal(unread.total, null);
  assert.deepEqual(unread.unread, ["계좌2"]);
  assert.equal(profitOf(buildPortfolio({ accounts: [account(1)], holdings: [row(), row({ account_id: 2, average_cost: null })], trades: [] }, rates).stocks[0]), null);
  assert.equal(buildPortfolio({ accounts: [], holdings: [], trades: [] }, rates), null);
});

test("PIA 의 종목 코드를 이 앱의 코드와 맞춘다", () => {
  assert.deepEqual(["AAPL.O", "AAPL", "BRK.B", "ABBV.K"].map(usSymbol), ["AAPL", "AAPL", "BRK-B", "ABBV"]);
  assert.ok(isSameStock({ code: "005930", currency: "KRW" }, "005930.KS"));
  assert.ok(isSameStock({ code: "AAPL.O", currency: "USD" }, "AAPL"));
  assert.ok(!isSameStock({ code: "", currency: "KRW" }, "005930.KS"));
});

/* ── 위험 ───────────────────────────────────────────────────── */

const DAY = 24 * 60 * 60 * 1000;
/** 매주 금요일의 종가. closeOf 는 몇 번째 주인지 받는다. */
const weekly = (weeks, closeOf, beta = 1) => ({
  beta,
  dates: Array.from({ length: weeks }, (_, index) => new Date(Date.UTC(2026, 11, 25) - (weeks - 1 - index) * 7 * DAY).toISOString().slice(0, 10)),
  close: Array.from({ length: weeks }, (_, index) => closeOf(index)),
});
const half = () => buildPortfolio({ accounts: [account(1)], holdings: [row(), row({ name: "나", symbol: "000660" }), cash("2000")], trades: [] }, rates);
const zigzag = (index) => (index % 2 ? 110 : 100);
const opposite = (index) => (index % 2 ? 100 : 110);

test("현금은 위험을 줄이고, 반대로 움직이는 종목은 서로 상쇄한다", () => {
  const same = riskOf(half(), () => weekly(60, zigzag, 1.2));
  assert.ok(Math.abs(same.beta - 0.6) < 1e-12); // 절반은 현금이다
  assert.ok(same.volatility > 0.3);
  const offset = riskOf(half(), ({ name }) => weekly(60, name === "가" ? zigzag : opposite));
  assert.ok(offset.volatility < same.volatility / 10);
});

test("자료가 모자란 종목은 추정하지 않고 이름을 알린다", () => {
  const detailOf = ({ name }) => (name === "가" ? weekly(60, zigzag) : weekly(30, zigzag));
  assert.deepEqual(riskOf(half(), detailOf), { beta: 0.5, volatility: null, unknown: ["나"] });
  assert.deepEqual(riskOf(half(), ({ name }) => (name === "가" ? null : weekly(60, zigzag))), { beta: null, volatility: null, unknown: ["가"] });
});

test("한 주 내내 쉰 시장이 있어도 같은 주끼리 비교한다", () => {
  const full = weekly(60, zigzag);
  const holiday = { ...full, dates: full.dates.toSpliced(40, 1), close: full.close.toSpliced(40, 1) };
  assert.ok(riskOf(half(), ({ name }) => (name === "가" ? full : holiday)).volatility > 0);
});

/* ── 거래 ───────────────────────────────────────────────────── */

test("사면 현금이 줄고 전체 금액은 그대로다", () => {
  const before = half();
  const [target] = before.stocks;
  const { portfolio: after, value } = trade(before, target, "buy", dec("5"), rates.get("KRW"));
  equal(value, "500");
  equal(after.cash, "1500");
  equal(after.stocks.reduce((all, stock) => all + stock.value.toNumber(), after.cash.toNumber()), before.total);
  assert.deepEqual(weightsBy(after, ({ name }) => name), [["가", 0.375], ["나", 0.25]]);
  equal(before.cash, "2000");
});

test("모두 팔면 목록에서 빠지고, 할 수 없는 거래는 이유를 준다", () => {
  const before = half();
  const [target] = before.stocks;
  const sold = trade(before, target, "sell", dec("10"), rates.get("KRW")).portfolio;
  assert.deepEqual(sold.stocks.map(({ name }) => name), ["나"]);
  equal(sold.cash, "3000");
  assert.match(trade(before, target, "sell", dec("11"), rates.get("KRW")).error, /수량/);
  assert.match(trade(before, target, "buy", dec("21"), rates.get("KRW")).error, /현금/);
});

test("최대 비중과 현금 중 작은 쪽까지만 산다", () => {
  const portfolio = half(); // 전체 4,000원, 종목마다 1,000원, 현금 2,000원
  const [target] = portfolio.stocks;
  equal(roomFor(portfolio, target, 33, rates.get("KRW")), "3");
  equal(roomFor(portfolio, target, 100, rates.get("KRW")), "20");
  equal(roomFor(portfolio, target, 20, rates.get("KRW")), "0");
});

/* ── 산 날 ──────────────────────────────────────────────────── */

const bought = (trades, more) => buildPortfolio({ accounts: [account(1)], holdings: [row(more)], trades }, rates).stocks[0].startedOn;
const deal = (flow, quantity, date, more = {}) => ({ currency: "KRW", symbol: "005930", flow, quantity, date, traded_on: null, ...more });

test("매매를 거꾸로 되돌려 지금 가진 주식을 처음 산 날을 찾는다", () => {
  const trades = [deal("buy", "4", "2026-12-10"), deal("sell", "2", "2026-12-05"), deal("buy", "8", "2026-12-03", { traded_on: "2026-12-01" }), deal("sell", "9", "2026-06-02"), deal("buy", "9", "2026-01-02")];
  assert.equal(bought(trades), "2026-12-01");
  assert.equal(bought([deal("buy", "10", "2026-12-10", { currency: "USD", symbol: "AAPL" })], { currency: "USD", symbol: "AAPL.O" }), "2026-12-10");
});

test("매매 내역이 모자라거나 맞지 않으면 산 날을 짐작하지 않는다", () => {
  assert.equal(bought([]), null);
  assert.equal(bought([deal("buy", "4", "2026-12-10")]), null);
  assert.equal(bought([deal("buy", "11", "2026-12-10")]), null);
  assert.equal(bought([deal("buy", "10", "2026-12-10", { symbol: "000660" })]), null);
});
