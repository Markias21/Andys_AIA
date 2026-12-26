/** 첫 화면: 최근 본 종목. */

import { card, el } from "../dom.js";
import { recentStocks } from "../storage.js";

export function homeView() {
  const stocks = recentStocks();
  return el(
    "div",
    { class: "stack" },
    card(
      "최근 본 종목",
      stocks.length
        ? el(
            "div",
            { class: "stock-list" },
            stocks.map(({ symbol, name, market }) =>
              el("a", { href: `#/stock/${symbol}` }, el("span", {}, name), el("small", {}, `${symbol} · ${market}`)),
            ),
          )
        : el("p", { class: "note" }, "위의 검색창에서 종목을 찾아 보세요. 한국과 미국의 주식과 ETF를 볼 수 있습니다."),
    ),
  );
}
