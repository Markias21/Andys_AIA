/** 첫 화면: 최근 본 종목과 시장 지표. */

import { card, el } from "../dom.js";
import { recentStocks } from "../storage.js";
import { marketGroups } from "./market.js";

export function homeView() {
  return el("div", { class: "stack" }, card("최근 본 종목", recentList(recentStocks())), marketGroups());
}

function recentList(stocks) {
  if (!stocks.length) {
    return el("p", { class: "note" }, "위의 검색창에서 종목을 찾아 보세요. 한국과 미국의 주식과 ETF를 볼 수 있습니다.");
  }
  return el(
    "div",
    { class: "chips" },
    stocks.map(({ symbol, name }) => el("a", { href: `#/stock/${symbol}`, title: symbol }, name)),
  );
}
