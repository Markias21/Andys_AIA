/** 종목 목록을 거르고 정렬하는 규칙. */

export const MARKETS = [["kr", "한국"], ["us", "미국"]];

// 가장 작은 기준은 engine/screener.py 의 min_market_cap 과 같다.
export const MIN_MARKET_CAPS = {
  kr: [[5e10, "500억 원"], [1e11, "1천억 원"], [3e11, "3천억 원"], [1e12, "1조 원"], [1e13, "10조 원"]],
  us: [[5e8, "5억 달러"], [2e9, "20억 달러"], [1e10, "100억 달러"], [5e10, "500억 달러"], [2e11, "2천억 달러"]],
};
export const DEFAULT_MIN_MARKET_CAP = { kr: 1e11, us: 2e9 };
export const SORTS = [["market_cap", "시가총액"], ["revenue_growth", "매출성장률"], ["operating_margin", "영업이익률"]];

/** industry 는 산업이나 섹터의 이름이고, 비어 있으면 전체다. 높은 순서로 정렬하며 값을 모르는 종목은 맨 뒤에 둔다. */
export function selectStocks(stocks, { industry, minMarketCap, hideLosses, sort }) {
  return stocks
    .filter((stock) => !industry || stock.industry === industry || stock.sector === industry)
    .filter((stock) => stock.market_cap >= minMarketCap)
    .filter((stock) => !hideLosses || stock.operating_margin === null || stock.operating_margin >= 0)
    .sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || b.market_cap - a.market_cap);
}
