/** 로컬 서버(engine/server.py)에서 데이터를 받는다. */

export class ApiError extends Error {}

export const search = (query) => get("search", { q: query });
export const loadMarket = () => get("market", {});
export const loadMarketSeries = (key) => get("market/series", { key });
export const loadChart = (symbol) => get("chart", { symbol });
export const loadProfile = (symbol) => get("profile", { symbol });
export const loadFinancials = (symbol) => get("financials", { symbol });
export const loadBacktest = (symbol, rules) => get("backtest", { symbol, ...rules });

async function get(name, query) {
  let response;
  try {
    response = await fetch(`/api/${name}?${new URLSearchParams(query)}`);
  } catch {
    throw new ApiError("프로그램에 연결할 수 없습니다. PC에서 실행 중인지 확인해 주세요.");
  }
  const body = await response.json();
  if (!response.ok) throw new ApiError(body.error);
  return body;
}
