/**
 * 야후와 네이버의 응답을 화면이 쓰는 모양으로 바꾼다. engine/service.py 의 chart, profile, financials, analysts, news 와 같은 모양이다.
 * 네트워크를 쓰지 않는 순수 함수들이라 테스트(Node)에서도 그대로 부른다.
 */

import { beta, macd, rsi, sma } from "./indicators.js";

const KOREA = { currency: "KRW", timezone: "Asia/Seoul", settledAt: "16:00" };
const KOSPI = { ...KOREA, name: "코스피", benchmark: "^KS11", benchmarkName: "코스피" };
const KOSDAQ = { ...KOREA, name: "코스닥", benchmark: "^KQ11", benchmarkName: "코스닥" };
const US = {
  currency: "USD",
  timezone: "America/New_York",
  settledAt: "16:30",
  name: "미국",
  benchmark: "^GSPC",
  benchmarkName: "S&P 500",
};

const KOREAN_SYMBOL = /^\d[0-9A-Z]{5}\.(KS|KQ)$/;
const US_SYMBOL = /^[A-Z][A-Z0-9]{0,5}(-[A-Z]{1,2})?$/;
const YEAR_MS = 52 * 7 * 86_400_000;

export function marketOf(symbol) {
  if (KOREAN_SYMBOL.test(symbol)) return symbol.endsWith(".KS") ? KOSPI : KOSDAQ;
  return US_SYMBOL.test(symbol) ? US : null;
}

export const isKorean = (symbol) => KOREAN_SYMBOL.test(symbol);

/* ── 검색 ───────────────────────────────────────────────────── */

export function parseSearch(payload) {
  const suffixes = { KOSPI: ".KS", KOSDAQ: ".KQ" };
  return (payload.items ?? []).flatMap(({ code, name, typeCode, nationCode }) => {
    let symbol = "";
    if (nationCode === "KOR" && suffixes[typeCode]) symbol = code + suffixes[typeCode];
    if (nationCode === "USA") symbol = code.replace(".", "-");
    return marketOf(symbol) ? [{ symbol, name, market: typeCode }] : [];
  });
}

/* ── 일봉 ───────────────────────────────────────────────────── */

/** 확정된 일봉만. 값이 비었거나 0 인 날은 가격을 알 수 없는 날이므로 뺀다. */
export function parseBars(payload, market, now = new Date()) {
  const [result] = payload.chart?.result ?? [];
  if (!result?.timestamp) return [];
  const [quote] = result.indicators.quote;
  const adjusted = result.indicators.adjclose?.[0].adjclose ?? quote.close;
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: result.meta.exchangeTimezoneName });
  const last = lastSettledDay(market, now);
  return result.timestamp
    .map((seconds, index) => ({
      date: day.format(seconds * 1000),
      open: quote.open[index],
      high: quote.high[index],
      low: quote.low[index],
      close: quote.close[index],
      adjusted: adjusted[index],
      volume: quote.volume[index] ?? 0,
    }))
    .filter(({ date, open, high, low, close, adjusted: total }) => date <= last && [open, high, low, close, total].every((price) => price > 0));
}

export function lastSettledDay({ timezone, settledAt }, now) {
  const [date, time] = now.toLocaleString("sv-SE", { timeZone: timezone }).split(" ");
  return time >= settledAt ? date : new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
}

export function chartView(symbol, bars) {
  const pick = (name) => bars.map((bar) => round(bar[name]));
  const close = bars.map((bar) => bar.close);
  const { line, signal } = macd(close);
  const from = new Date(Date.parse(bars.at(-1).date) - YEAR_MS).toISOString().slice(0, 10);
  const year = bars.filter(({ date }) => date >= from);
  return {
    symbol,
    currency: marketOf(symbol).currency,
    dates: bars.map(({ date }) => date),
    open: pick("open"),
    high: pick("high"),
    low: pick("low"),
    close: pick("close"),
    volume: pick("volume"),
    ma20: sma(close, 20).map(round),
    ma60: sma(close, 60).map(round),
    ma120: sma(close, 120).map(round),
    rsi: rsi(close).map(round),
    macd: line.map(round),
    macd_signal: signal.map(round),
    high_52w: Math.max(...year.map(({ high }) => high)),
    low_52w: Math.min(...year.map(({ low }) => low)),
    is_stale: false,
  };
}

/* ── 기업 정보 ───────────────────────────────────── */

export function parseInfo(symbol, payload) {
  const [result] = payload.quoteSummary?.result ?? [];
  if (!result?.price?.quoteType) return null;
  const { price, assetProfile = {}, summaryDetail = {}, financialData = {} } = result;
  const dividend = raw(summaryDetail.dividendYield) ?? raw(summaryDetail.yield); // ETF 는 yield 에 담겨 있다
  return {
    name: price.longName ?? price.shortName ?? symbol,
    is_etf: price.quoteType === "ETF",
    sector: assetProfile.sector ?? null,
    industry: assetProfile.industry ?? null,
    summary: assetProfile.longBusinessSummary ?? null,
    currency: price.currency ?? null,
    market_cap: raw(price.marketCap),
    per: raw(summaryDetail.trailingPE),
    roe: raw(financialData.returnOnEquity),
    dividend_yield: dividend === null ? null : dividend * 100,
  };
}

/** 네이버의 국내 종목 지표. 야후에는 국내 PER 이 없고 이름이 영문이며, 시가총액에 우선주가 섞여 있다. */
export function parseKorean(payload) {
  const values = Object.fromEntries((payload.totalInfos ?? []).map(({ code, value }) => [code, value]));
  const number = (text) => {
    const value = Number.parseFloat((text ?? "").replaceAll(",", ""));
    return Number.isFinite(value) ? value : null;
  };
  const units = { 조: 1e12, 억: 1e8 };
  const parts = [...(values.marketValue ?? "").matchAll(/([\d,]+)(조|억)/g)];
  return {
    name: payload.stockName ?? null,
    per: number(values.per),
    pbr: number(values.pbr),
    dividend_yield: number(values.dividendYieldRatio),
    market_cap: parts.reduce((sum, [, digits, unit]) => sum + number(digits) * units[unit], 0) || null,
  };
}

/* ── 애널리스트 전망과 기사 ─────────────────────────────────── */

export function analystsView(summary, naver, reports) {
  const { price = {}, financialData = {} } = summary.quoteSummary?.result?.[0] ?? {};
  const [now, target] = [raw(financialData.currentPrice), raw(financialData.targetMedianPrice)];
  const consensus = naver.consensusInfo;
  const mean = Number.parseFloat((consensus?.priceTargetMean ?? "").replaceAll(",", ""));
  return {
    currency: price.currency ?? null,
    price: now,
    target,
    low: raw(financialData.targetLowPrice),
    high: raw(financialData.targetHighPrice),
    count: raw(financialData.numberOfAnalystOpinions),
    rating: raw(financialData.recommendationMean),
    upside: target && now ? round(target / now - 1) : null,
    consensus: mean ? { target: mean, date: consensus.createDate } : null,
    reports: reports.map(({ title, brokerName, writeDate, researchId }) => ({
      title,
      source: brokerName,
      at: writeDate,
      url: `https://m.stock.naver.com/investment/research/company/${researchId}`,
    })),
  };
}

/** 같은 사건을 다룬 기사는 묶여 있다. 묶음마다 첫 기사만 쓴다. */
export function parseKoreanNews(groups) {
  return groups.flatMap(({ items }) =>
    items.slice(0, 1).map(({ titleFull, officeName, datetime, mobileNewsUrl }) => ({
      title: unescape(titleFull),
      source: officeName,
      at: datetime.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/, "$1-$2-$3T$4:$5:00+09:00"),
      url: mobileNewsUrl,
    })),
  );
}

/** 이 종목을 다룬다고 표시된 기사만 쓴다. */
export function parseNews({ news = [] }, symbol) {
  return news
    .filter(({ relatedTickers = [] }) => relatedTickers.includes(symbol))
    .map(({ title, publisher, providerPublishTime, link }) => ({
      title,
      source: publisher,
      at: new Date(providerPublishTime * 1000).toISOString(),
      url: link,
    }));
}

const ENTITIES = { "&quot;": '"', "&#39;": "'", "&#039;": "'", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&amp;": "&" };
const unescape = (text) => text.replaceAll(/&(?:quot|#0?39|lt|gt|nbsp|amp);/g, (entity) => ENTITIES[entity]);

/* ── 재무제표 ───────────────────────────────────────────────── */

const STATEMENT_ROWS = {
  revenue: ["TotalRevenue", "OperatingRevenue"],
  operating_income: ["OperatingIncome"],
  net_income: ["NetIncome"],
  liabilities: ["TotalLiabilitiesNetMinorityInterest"],
  equity: ["StockholdersEquity"],
};
const FREQUENCIES = ["annual", "quarterly"];

/** 야후에 한 번에 물을 재무제표 항목들 */
export const STATEMENT_TYPES = FREQUENCIES.flatMap((frequency) =>
  Object.values(STATEMENT_ROWS).flatMap((names) => names.map((name) => frequency + name)),
);

export function parseFinancials(payload) {
  const cells = new Map();
  let currency = null;
  for (const series of payload.timeseries?.result ?? []) {
    const [type] = series.meta.type;
    for (const item of series[type] ?? []) {
      if (!item) continue;
      cells.set(`${type} ${item.asOfDate}`, raw(item.reportedValue));
      currency = item.currencyCode ?? currency;
    }
  }
  const periods = (frequency) => {
    const dates = [...new Set([...cells.keys()].filter((key) => key.startsWith(frequency)).map((key) => key.split(" ")[1]))].sort();
    return dates
      .map((date) => ({
        period: date.slice(0, 7),
        ...Object.fromEntries(
          Object.entries(STATEMENT_ROWS).map(([key, names]) => [
            key,
            names.map((name) => cells.get(`${frequency}${name} ${date}`)).find((value) => value !== undefined) ?? null,
          ]),
        ),
      }))
      .filter(({ revenue, net_income: income }) => revenue !== null || income !== null);
  };
  return { currency, annual: periods("annual"), quarterly: periods("quarterly") };
}

export function profileView(symbol, { info, korean, financials, bars, benchmark }) {
  const market = marketOf(symbol);
  const known = Object.fromEntries(Object.entries(korean ?? {}).filter(([, value]) => value !== null));
  return {
    ...info,
    market: market.name,
    pbr: priceToBook(info, financials),
    ...known,
    beta: beta(bars, benchmark),
    beta_benchmark: market.benchmarkName,
  };
}

/** 야후의 PBR 은 주식 종류가 여럿인 회사(BRK-B)에서 틀리므로 시가총액 ÷ 자본으로 계산한다. */
function priceToBook(info, { currency, annual, quarterly }) {
  const equity = (quarterly.at(-1) ?? annual.at(-1))?.equity;
  if (!(equity > 0) || !info.market_cap || currency !== info.currency) return null;
  return info.market_cap / equity;
}

/** 야후는 값을 {raw, fmt} 로 준다. */
function raw(value) {
  return Number.isFinite(value?.raw) ? value.raw : null;
}

function round(value) {
  return value === null ? null : Math.round(value * 1e4) / 1e4;
}
