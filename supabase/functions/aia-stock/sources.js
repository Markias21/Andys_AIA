/** 야후와 네이버를 부른다. 받은 값은 함수가 떠 있는 동안 잠시 다시 쓴다. */

import * as korean from "./korean.js";
import * as stock from "./stock.js";

const YAHOO = "https://query1.finance.yahoo.com";
const HEADERS = { "User-Agent": "Mozilla/5.0" };
const TIMEOUT_MS = 12_000;
const KEEP_MS = 30 * 60_000;
const KEEP_ENTRIES = 40;
const NAVER = "https://m.stock.naver.com/api/stock";
const REPORT_COUNT = 5;
const NEWS_COUNT = 10;
const HISTORY_YEARS = 10;
const STATEMENTS_FROM = 1_480_000_000; // 2016년 11월. 야후가 주는 가장 오래된 재무제표보다 앞이다

export class NotFound extends Error {}

const kept = new Map();

function keep(key, load) {
  const saved = kept.get(key);
  if (saved && Date.now() - saved.at < KEEP_MS) return saved.value;
  const value = load();
  value.catch(() => kept.delete(key)); // 실패는 기억하지 않는다
  kept.delete(key);
  kept.set(key, { at: Date.now(), value });
  if (kept.size > KEEP_ENTRIES) kept.delete(kept.keys().next().value);
  return value;
}

export async function search(query) {
  return stock.parseSearch(await json(`https://ac.stock.naver.com/ac?${new URLSearchParams({ q: query, target: "stock" })}`));
}

export async function chart(symbol) {
  return stock.chartView(symbol, await bars(symbol, stock.marketOf(symbol)));
}

export const financials = (symbol) =>
  keep(`financials ${symbol}`, async () => {
    const query = new URLSearchParams({
      symbol,
      type: stock.STATEMENT_TYPES.join(","),
      period1: String(STATEMENTS_FROM),
      period2: String(Math.floor(Date.now() / 1000)),
    });
    const [payload, naver] = await Promise.all([
      json(`${YAHOO}/ws/fundamentals-timeseries/v1/finance/timeseries/${symbol}?${query}`),
      stock.isKorean(symbol) ? koreanFinancials(symbol) : null,
    ]);
    const parsed = stock.parseFinancials(payload);
    return naver ? korean.mergeFinancials(parsed, naver) : parsed;
  });

export async function profile(symbol) {
  const market = stock.marketOf(symbol);
  const [info, naver, statements, prices, benchmark] = await Promise.all([
    companyInfo(symbol),
    stock.isKorean(symbol) ? koreanIndicators(symbol) : null,
    financials(symbol),
    bars(symbol, market),
    bars(market.benchmark, market),
  ]);
  return stock.profileView(symbol, { info, korean: naver, financials: statements, bars: prices, benchmark });
}

const bars = (symbol, market) =>
  keep(`bars ${symbol}`, async () => {
    const [payload, naver] = await Promise.all([
      json(`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${HISTORY_YEARS}y&interval=1d`),
      stock.isKorean(symbol) ? koreanBars(symbol) : null,
    ]);
    const parsed = stock.parseBars(payload, market);
    if (!parsed.length) throw new NotFound();
    return naver ? korean.mergeBars(parsed, naver) : parsed;
  });

const codeOf = (symbol) => symbol.split(".")[0];

async function koreanBars(symbol) {
  const format = (day) => `${day.toISOString().slice(0, 10).replaceAll("-", "")}0000`;
  const [start, end] = [new Date(), new Date()];
  start.setUTCFullYear(end.getUTCFullYear() - HISTORY_YEARS);
  const query = new URLSearchParams({ startDateTime: format(start), endDateTime: format(end) });
  return korean.parseBars(await json(`https://api.stock.naver.com/chart/domestic/item/${codeOf(symbol)}/day?${query}`));
}

async function koreanFinancials(symbol) {
  const load = async (kind) => [kind, await json(`${NAVER}/${codeOf(symbol)}/finance/${kind}`)];
  return korean.parseFinancials(Object.fromEntries(await Promise.all(korean.FINANCE_KINDS.map(load))));
}

const integration = (symbol) => keep(`korean ${symbol}`, () => json(`${NAVER}/${codeOf(symbol)}/integration`));
const koreanIndicators = async (symbol) => stock.parseKorean(await integration(symbol));

/** 목표주가는 야후, 국내 증권사의 평균과 리포트는 네이버. */
export async function analysts(symbol) {
  const isKorean = stock.isKorean(symbol);
  const [summary, naver, reports] = await Promise.all([
    quoteSummary(symbol),
    isKorean ? integration(symbol) : {},
    isKorean ? json(`https://m.stock.naver.com/api/research/stock/${codeOf(symbol)}?page=1&pageSize=${REPORT_COUNT}`) : [],
  ]);
  return stock.analystsView(summary, naver, reports);
}

export const news = (symbol) =>
  keep(`news ${symbol}`, async () => {
    if (stock.isKorean(symbol)) {
      return stock.parseKoreanNews(await json(`https://m.stock.naver.com/api/news/stock/${codeOf(symbol)}?page=1&pageSize=${NEWS_COUNT}`));
    }
    const query = new URLSearchParams({ q: symbol, newsCount: String(NEWS_COUNT), quotesCount: "0" });
    return stock.parseNews(await json(`${YAHOO}/v1/finance/search?${query}`), symbol);
  });

async function companyInfo(symbol) {
  const info = stock.parseInfo(symbol, await quoteSummary(symbol));
  if (info === null) throw new NotFound();
  return info;
}

const quoteSummary = (symbol) =>
  keep(`info ${symbol}`, async () => {
    const { cookie, crumb } = await keep("crumb", signInToYahoo);
    const query = new URLSearchParams({ modules: "price,assetProfile,summaryDetail,financialData", crumb });
    return json(`${YAHOO}/v10/finance/quoteSummary/${symbol}?${query}`, { Cookie: cookie });
  });

/** 야후의 기업 정보는 쿠키와 짝이 맞는 확인 값(crumb)이 있어야 준다. 계정은 필요 없다. */
async function signInToYahoo() {
  const first = await fetch("https://fc.yahoo.com", { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  await first.body?.cancel();
  const cookie = (first.headers.get("set-cookie") ?? "").split(";")[0];
  const crumb = await (await get(`${YAHOO}/v1/test/getcrumb`, { Cookie: cookie })).text();
  return { cookie, crumb };
}

const json = async (url, headers) => (await get(url, headers)).json();

async function get(url, headers = {}) {
  const response = await fetch(url, { headers: { ...HEADERS, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 404) throw new NotFound();
  if (!response.ok) throw new Error(`${new URL(url).hostname} 이 ${response.status} 로 답했다`);
  return response;
}
