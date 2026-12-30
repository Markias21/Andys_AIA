/**
 * 액티브 투자 전체의 비중과 위험을 계산한다.
 *
 * 잔고를 AIA 의 서버에 보내지 않으려고 이 계산만은 화면이 한다. 금액은 십진수로, 비중과 위험은
 * 통계이므로 부동소수점으로 계산한다. 모르는 값은 0 으로 치지 않고 null 로 두며, 합계도 null 이 된다.
 */

import { add, compare, dec, divideDown, multiply, subtract, sum, ZERO } from "./decimal.js";

export const WON = "KRW";
const RATE_SCALE = 10;
const RISK_WEEKS = 52;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MONDAY_SHIFT_MS = 3 * 24 * 60 * 60 * 1000; // 1970-01-01 은 목요일이라 월요일에 주가 바뀌도록 민다

/** 고시 환율(엔화는 100엔당)을 통화 1단위당 원화로 바꾼다. */
export const ratesOf = (rows) =>
  new Map([[WON, dec("1")], ...rows.map(({ currency, price, unit }) => [currency, divideDown(price, unit, RATE_SCALE)])]);

/** PIA 와 증권사의 미국 종목 코드(AAPL.O, BRK.B)를 이 앱의 코드(AAPL, BRK-B)로 바꾼다. */
export const usSymbol = (code) => code.replace(/\.([AB])$/, "-$1").replace(/\.[A-Z]$/, "");

/** PIA 에서 읽은 보유 종목이 이 앱의 종목(005930.KS, AAPL)과 같은지. */
export const isSameStock = ({ code, currency }, symbol) =>
  code !== "" && (currency === WON ? symbol.split(".")[0] === code && symbol.includes(".") : usSymbol(code) === symbol);

/**
 * PIA 의 행으로 액티브 투자의 현황을 만든다. 여러 계좌의 같은 종목은 합친다. 액티브 투자에 등록한 계좌가 없으면 null.
 * @param {{accounts: object[], holdings: object[], trades: object[]}} rows 액티브 투자의 계좌, 자산, 매매 내역(최근 것부터). 숫자는 십진 문자열이다
 * @param {Map<string, import("./decimal.js").Dec>} rates 통화 1단위당 원화
 */
export function buildPortfolio({ accounts, holdings, trades }, rates) {
  if (!accounts.length) return null;
  const owned = holdings.map((row) => ({ ...row, quantity: dec(row.quantity) })).filter(({ quantity }) => compare(quantity, ZERO) > 0);
  const valueOf = ({ quantity, price, currency }) => (rates.has(currency) ? multiply(multiply(quantity, price), rates.get(currency)) : null);

  const groups = new Map();
  for (const row of owned.filter(({ kind }) => kind !== "cash")) {
    const key = `${row.currency}|${row.symbol || row.name}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const stocks = [...groups.values()].map((rows) => {
    const [{ name, symbol: code, currency, price }] = rows;
    const costs = rows.map(({ average_cost: cost, quantity }) => (cost === null ? null : multiply(cost, quantity)));
    const quantity = sum(rows.map((row) => row.quantity));
    return {
      name,
      code,
      currency,
      price: dec(price),
      quantity,
      startedOn: startOf(trades.filter((row) => row.currency === currency && code !== "" && usSymbol(row.symbol) === usSymbol(code)), quantity),
      value: total(rows.map(valueOf)),
      cost: total(costs),
    };
  });
  const cash = total(owned.filter(({ kind }) => kind === "cash").map(valueOf));
  // 연동했지만 한 번도 읽지 못한 계좌는 비어 있는 것이 아니라 모르는 것이다.
  const unread = accounts.filter(({ id, account_tail: tail, synced_at: at }) => tail && !at && !holdings.some((row) => row.account_id === id));
  const oldest = (dates) => dates.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  return {
    stocks: stocks.sort((a, b) => compare(b.value ?? ZERO, a.value ?? ZERO)),
    cash,
    total: unread.length ? null : total([cash, ...stocks.map(({ value }) => value)]),
    unread: unread.map(({ name }) => name),
    missingCurrencies: [...new Set(owned.map(({ currency }) => currency).filter((currency) => !rates.has(currency)))],
    failed: accounts.filter(({ sync_error: error }) => error).map(({ name }) => name),
    syncedAt: oldest(accounts.map(({ synced_at: at }) => at)),
    pricedAt: oldest(owned.map(({ price_updated_at: at }) => at)),
  };
}

/**
 * 지금 가진 주식을 처음 산 날. 지금의 수량에서 매매를 거꾸로 되돌려 0이 되는 날을 찾는다.
 * 매매 내역이 모자라거나 잔고와 맞지 않으면 null.
 */
function startOf(trades, quantity) {
  let left = quantity;
  for (const { flow, date, traded_on: tradedOn, quantity: amount } of trades) {
    left = flow === "buy" ? subtract(left, amount) : add(left, amount);
    const order = compare(left, ZERO);
    if (order === 0) return tradedOn ?? date;
    if (order < 0) return null;
  }
  return null;
}

const total = (values) => (values.includes(null) ? null : sum(values));

/** 전체에서 차지하는 비율. */
export function shareOfTotal(value, whole) {
  return value === null || whole === null || compare(whole, ZERO) === 0 ? null : value.toNumber() / whole.toNumber();
}

/** 원화로 계산한 수익률. 매입 금액을 모르면 null. */
export const profitOf = ({ value, cost }) => (value === null || cost === null || compare(cost, ZERO) === 0 ? null : value.toNumber() / cost.toNumber() - 1);

/**
 * 현금까지 포함한 전체의 베타와 변동성. 현금은 둘 다 0 이다.
 * @param {(stock: object) => {beta: number | null, dates: string[], close: number[]} | null} detailOf
 * @returns {{beta: number | null, volatility: number | null, unknown: string[]}} unknown 은 값을 몰라 계산을 막은 종목
 */
export function riskOf(portfolio, detailOf) {
  const parts = portfolio.stocks.map((stock) => ({ name: stock.name, weight: shareOfTotal(stock.value, portfolio.total), detail: detailOf(stock) }));
  if (parts.some(({ weight }) => weight === null)) return { beta: null, volatility: null, unknown: [] };
  if (!parts.length) return { beta: 0, volatility: 0, unknown: [] };

  const hasBeta = parts.every(({ detail }) => detail && detail.beta !== null);
  const lastWeek = Math.min(...parts.map(({ detail }) => (detail ? weekOf(detail.dates.at(-1)) : Infinity)));
  const returns = parts.map(({ detail }) => detail && weeklyReturns(detail, lastWeek));
  return {
    beta: hasBeta ? parts.reduce((all, { weight, detail }) => all + weight * detail.beta, 0) : null,
    volatility: returns.includes(null)
      ? null
      : deviation(returns[0].map((_, week) => parts.reduce((all, { weight }, index) => all + weight * returns[index][week], 0))) * Math.sqrt(RISK_WEEKS),
    unknown: parts.filter(({ detail }, index) => !detail || detail.beta === null || returns[index] === null).map(({ name }) => name),
  };
}

const weekOf = (date) => Math.floor((Date.parse(date) + MONDAY_SHIFT_MS) / WEEK_MS);

/** lastWeek 까지 1년의 주간 수익률. 한 주 내내 쉬면 그 주는 0 이다. 상장한 지 1년이 안 되면 null. */
function weeklyReturns({ dates, close }, lastWeek) {
  const byWeek = new Map(dates.map((date, index) => [weekOf(date), close[index]]));
  const firstWeek = lastWeek - RISK_WEEKS;
  if (weekOf(dates[0]) > firstWeek) return null;
  let before = close[dates.findLastIndex((date) => weekOf(date) <= firstWeek)];
  return Array.from({ length: RISK_WEEKS }, (_, index) => {
    const now = byWeek.get(firstWeek + 1 + index) ?? before;
    const change = now / before - 1;
    before = now;
    return change;
  });
}

function deviation(values) {
  const mean = values.reduce((all, value) => all + value, 0) / values.length;
  return Math.sqrt(values.reduce((all, value) => all + (value - mean) ** 2, 0) / (values.length - 1));
}

/** 이름별 비중의 합. 큰 것부터 준다. @returns {[string, number][]} */
export function weightsBy(portfolio, nameOf) {
  const weights = new Map();
  for (const stock of portfolio.stocks) {
    const name = nameOf(stock);
    weights.set(name, (weights.get(name) ?? 0) + shareOfTotal(stock.value, portfolio.total));
  }
  return [...weights].sort(([, a], [, b]) => b - a);
}

/**
 * 거래한 뒤의 현황. 수수료와 세금은 빼지 않는다. 할 수 없는 거래면 error 에 이유를 준다.
 * @param {{name: string, code: string, currency: string, price: import("./decimal.js").Dec, quantity: import("./decimal.js").Dec}} target
 *        아직 없는 종목이면 quantity 가 0 이다
 * @returns {{portfolio?: object, value?: import("./decimal.js").Dec, error?: string}}
 */
export function trade(portfolio, target, side, quantity, rate) {
  const value = multiply(multiply(quantity, target.price), rate);
  if (side === "buy" && compare(value, portfolio.cash) > 0) return { value, error: "현금이 부족합니다. 먼저 다른 종목을 팔거나 입금해야 합니다." };
  if (side === "sell" && compare(quantity, target.quantity) > 0) return { value, error: "가지고 있는 수량보다 많이 팔 수 없습니다." };

  const [plus, minus] = side === "buy" ? [add, subtract] : [subtract, add];
  const left = plus(target.quantity, quantity);
  const traded = { ...target, quantity: left, value: multiply(multiply(left, target.price), rate) };
  const others = portfolio.stocks.filter((stock) => stock !== target);
  return {
    value,
    portfolio: { ...portfolio, stocks: compare(left, ZERO) > 0 ? [...others, traded] : others, cash: minus(portfolio.cash, value) },
  };
}

/** 최대 비중과 가진 현금 안에서 더 살 수 있는 주식 수. */
export function roomFor(portfolio, target, weightPercent, rate) {
  const limit = divideDown(multiply(portfolio.total, weightPercent), 100, RATE_SCALE);
  const left = subtract(limit, multiply(multiply(target.quantity, target.price), rate));
  if (compare(left, ZERO) <= 0) return ZERO;
  return divideDown(compare(left, portfolio.cash) < 0 ? left : portfolio.cash, multiply(target.price, rate));
}
