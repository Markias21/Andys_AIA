/** 종목 목록을 거르고 정렬하는 규칙. */

export const MARKETS = [["kr", "한국"], ["us", "미국"]];

// 가장 작은 기준은 engine/screener.py 의 min_market_cap 과 같다.
export const MIN_MARKET_CAPS = {
  kr: [[5e10, "500억 원"], [1e11, "1천억 원"], [3e11, "3천억 원"], [1e12, "1조 원"], [1e13, "10조 원"]],
  us: [[5e8, "5억 달러"], [2e9, "20억 달러"], [1e10, "100억 달러"], [5e10, "500억 달러"], [2e11, "2천억 달러"]],
};
export const DEFAULT_MIN_MARKET_CAP = { kr: 1e11, us: 2e9 };
export const SORTS = [["market_cap", "시가총액"], ["revenue_growth", "매출성장률"], ["operating_margin", "영업이익률"]];

export const marketKey = (market) => (MARKETS.some(([key]) => key === market) ? market : MARKETS[0][0]);

const belongsTo = (stock, industry) => stock.industry === industry || stock.sector === industry;
export const hasIndustry = (stocks, industry) => stocks.some((stock) => belongsTo(stock, industry));

/** industry 는 산업이나 섹터의 이름이고, 비어 있으면 전체다. 높은 순서로 정렬하며 값을 모르는 종목은 맨 뒤에 둔다. */
export function selectStocks(stocks, { industry, minMarketCap, hideLosses, sort }) {
  return stocks
    .filter((stock) => !industry || belongsTo(stock, industry))
    .filter((stock) => stock.market_cap >= minMarketCap)
    .filter((stock) => !hideLosses || stock.operating_margin === null || stock.operating_margin >= 0)
    .sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || b.market_cap - a.market_cap);
}

// 목표주가가 나온 지 며칠까지 볼지. 기간은 engine/opinions.py 의 WINDOWS_DAYS 와 같다.
export const OPINION_WINDOWS = [[30, "최근 1개월"], [90, "최근 3개월"], [180, "최근 6개월"]];
export const DEFAULT_WINDOW = 90;

/** 고른 기간에 증권사 minFirms 곳 이상이 목표주가를 낸 종목. 그 기간의 집계(target, upside, count, latest 등)를 붙인다. */
export function withinWindow(stocks, days, minFirms) {
  return stocks.filter(({ windows }) => windows[days]?.count >= minFirms).map((stock) => ({ ...stock, ...stock.windows[days] }));
}

// 종목이 이보다 적은 산업은 한두 종목에 좌우되므로 순위에서 뺀다.
export const MIN_STOCKS_TO_RANK = 3;

/** 산업(by: "industry")이나 섹터(by: "sector")별 상승여력의 중앙값. 높은 순서다. */
export function rankIndustries(stocks, by) {
  return [...Map.groupBy(stocks.filter((stock) => stock[by]), (stock) => stock[by])]
    .filter(([, members]) => members.length >= MIN_STOCKS_TO_RANK)
    .map(([key, members]) => ({ key, count: members.length, upside: median(members.map(({ upside }) => upside)) }))
    .sort((a, b) => b.upside - a.upside);
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
