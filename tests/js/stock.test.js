import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as korean from "../../supabase/functions/aia-stock/korean.js";
import * as stock from "../../supabase/functions/aia-stock/stock.js";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/stock.json", import.meta.url)));
const toBars = (rows) => rows.map(([date, open, high, low, close, adjusted, volume]) => ({ date, open, high, low, close, adjusted, volume }));
const close = (actual, expected, name) => {
  if (expected === null) assert.equal(actual, null, name);
  else assert.ok(Math.abs(actual - expected) < 1e-3, `${name}: ${actual} ≠ ${expected}`);
};

test("지표와 베타가 Python 의 계산과 같다", () => {
  const { symbol, expected } = fixture;
  const [bars, benchmark] = [toBars(fixture.bars), toBars(fixture.benchmark)];
  const financials = { currency: "USD", annual: [], quarterly: [] };
  const actual = {
    ...stock.chartView(symbol, bars),
    beta: stock.profileView(symbol, { info: {}, korean: null, financials, bars, benchmark }).beta,
  };
  for (const [name, values] of Object.entries(expected)) {
    if (!Array.isArray(values)) close(actual[name], values, name);
    else {
      assert.equal(actual[name].length, values.length);
      values.forEach((value, index) => close(actual[name][index], value, `${name}[${index}]`));
    }
  }
});

test("네이버와 야후를 합친 결과가 Python 과 같다", () => {
  const { yahoo_bars: yahoo, naver_bars: naver, bars, yahoo_financials: old, naver_financials: income, financials } = fixture.korean;
  const naverBars = naver.map(([date, open, high, low, price, volume]) => ({ date, open, high, low, close: price, volume }));
  const merged = korean.mergeBars(toBars(yahoo), naverBars);
  assert.deepEqual(merged.map(({ date }) => date), bars.map(([date]) => date));
  toBars(bars).forEach(({ date, ...expected }, index) => {
    for (const [name, value] of Object.entries(expected)) close(merged[index][name], value, `${date} ${name}`);
  });
  assert.deepEqual(korean.mergeFinancials(old, income), financials);
});

test("네이버의 일봉과 실적", () => {
  const row = { localDate: "20260102", openPrice: 1, highPrice: 3, lowPrice: 0.5, closePrice: 2, accumulatedTradingVolume: 9 };
  assert.deepEqual(korean.parseBars([row]), [{ date: "2026-01-02", open: 1, high: 3, low: 0.5, close: 2, volume: 9 }]);
  const financeInfo = {
    trTitleList: [{ key: "202512", isConsensus: "N" }, { key: "202612", isConsensus: "Y" }],
    rowList: [{ title: "매출액", columns: { 202512: { value: "1,234" }, 202612: { value: "9" } } }, { title: "영업이익", columns: { 202512: { value: "-" } } }],
  };
  assert.deepEqual(korean.parseFinancials({ annual: { financeInfo }, quarter: { financeInfo: null } }), {
    annual: [{ period: "2025-12", revenue: 123_400_000_000, operating_income: null, net_income: null }],
    quarterly: [],
  });
});

test("종목 코드와 검색 결과", () => {
  assert.equal(stock.marketOf("005930.KS").name, "코스피");
  assert.equal(stock.marketOf("0162Z0.KQ").name, "코스닥");
  assert.equal(stock.marketOf("BRK-B").name, "미국");
  for (const wrong of ["", "^KS11", "../etc", "7203.T", "aapl", "A?x=1"]) assert.equal(stock.marketOf(wrong), null);
  const items = [
    { code: "005930", name: "삼성전자", typeCode: "KOSPI", nationCode: "KOR" },
    { code: "BRK.B", name: "버크셔", typeCode: "NYSE", nationCode: "USA" },
    { code: "2788", name: "일본", typeCode: "TOKYO", nationCode: "JPN" },
    { code: "123456", name: "코넥스", typeCode: "KONEX", nationCode: "KOR" },
  ];
  assert.deepEqual(stock.parseSearch({ items }).map(({ symbol }) => symbol), ["005930.KS", "BRK-B"]);
});

test("가격이 빈 날과 아직 마감하지 않은 날은 뺀다", () => {
  const days = ["2026-12-22", "2026-12-23", "2026-12-24"].map((day) => Date.parse(`${day}T00:00:00Z`) / 1000);
  const prices = [10, null, 12];
  const payload = {
    chart: {
      result: [
        {
          meta: { exchangeTimezoneName: "Asia/Seoul" },
          timestamp: days,
          indicators: { quote: [{ open: prices, high: prices, low: prices, close: prices, volume: [1, null, 3] }], adjclose: [{ adjclose: prices }] },
        },
      ],
    },
  };
  const dates = (now) => stock.parseBars(payload, stock.marketOf("005930.KS"), new Date(now)).map(({ date }) => date);
  assert.deepEqual(dates("2026-12-24T06:59:00Z"), ["2026-12-22"]);
  assert.deepEqual(dates("2026-12-24T07:00:00Z"), ["2026-12-22", "2026-12-24"]);
  assert.deepEqual(stock.parseBars({ chart: { result: null } }, stock.marketOf("AAPL")), []);
});

test("국내 지표와 재무제표", () => {
  const infos = { per: "5.78배", pbr: "-", dividendYieldRatio: "3.27%", marketValue: "10조 1,591억" };
  const totalInfos = Object.entries(infos).map(([code, value]) => ({ code, value }));
  assert.deepEqual(stock.parseKorean({ stockName: "가나", totalInfos }), {
    name: "가나",
    per: 5.78,
    pbr: null,
    dividend_yield: 3.27,
    market_cap: 10_159_100_000_000,
  });
  const series = (type, value) => ({
    meta: { type: [type] },
    [type]: [null, { asOfDate: "2025-12-31", currencyCode: "USD", reportedValue: { raw: value } }],
  });
  const result = [series("annualOperatingRevenue", 5), series("annualNetIncome", 1), series("annualStockholdersEquity", 9), { meta: { type: ["quarterlyNetIncome"] } }];
  assert.deepEqual(stock.parseFinancials({ timeseries: { result } }), {
    currency: "USD",
    annual: [{ period: "2025-12", revenue: 5, operating_income: null, net_income: 1, liabilities: null, equity: 9 }],
    quarterly: [],
  });
});

test("애널리스트 전망과 기사가 Python 과 같다", () => {
  const { quote_summary: summary, integration, reports, korean_news: koreanNews, news, expected } = fixture.outlook;
  assert.deepEqual(stock.analystsView(summary, integration, reports), expected.analysts);
  assert.deepEqual(stock.parseKoreanNews(koreanNews), expected.korean_news);
  const plain = (articles) => articles.map((article) => ({ ...article, at: Date.parse(article.at) }));
  assert.deepEqual(plain(stock.parseNews(news, "AAPL")), plain(expected.news));
  const empty = stock.analystsView({ quoteSummary: { result: [{ price: { currency: "USD" } }] } }, {}, []);
  assert.deepEqual([empty.target, empty.upside, empty.consensus], [null, null, null]);
});
