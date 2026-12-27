/** 전망: 애널리스트의 목표주가로 본 상승여력이 높은 산업과 종목, 관련 기사. */

import { loadNews, loadOutlook } from "../api.js";
import { articleList, card, choices, collectedNote, el, partialNotice, pending, staleNotice, table, termLabel } from "../dom.js";
import { change, dateRange, direction, price } from "../format.js";
import { industryName } from "../industries.js";
import { DEFAULT_MIN_MARKET_CAP, hasIndustry, marketKey, MARKETS, MIN_STOCKS_TO_RANK, rankIndustries, DEFAULT_WINDOW, selectStocks, withinWindow } from "../stocks.js";
import { firmCountSelect, industrySelect, marketCapSelect, windowSelect } from "./filters.js";

const INDUSTRY_PAGE_SIZE = 10;
const STOCK_PAGE_SIZE = 20;
const NEWS_STOCKS = 5;
const NEWS_PER_STOCK = 3;

// 종목을 보고 돌아왔을 때 고른 조건이 남아 있도록 화면 밖에 둔다.
const chosen = { minMarketCap: { ...DEFAULT_MIN_MARKET_CAP }, window: DEFAULT_WINDOW, minFirms: 2, by: "industry" };

const address = (market, industry) => `#/outlook/${market}${industry ? `/${encodeURIComponent(industry)}` : ""}`;

export function outlookView(market, industry = "") {
  const current = marketKey(market);
  return el(
    "div",
    { class: "stack" },
    el("h1", {}, "애널리스트 전망"),
    choices("시장", MARKETS, current, (next) => (location.hash = address(next))),
    pending(loadOutlook(current), (data) => content(data, current, industry), "전망을 불러오는 중입니다. 처음에는 몇 분 걸릴 수 있습니다."),
  );
}

function content({ stocks, currency, is_stale, is_partial, ...collected }, market, wanted) {
  const industry = hasIndustry(stocks, wanted) ? wanted : "";
  const hasSectors = stocks.some(({ sector }) => sector);
  const industries = el("div", { class: "slot listing" });
  const list = el("div", { class: "slot listing" });
  const news = el("div", { class: "slot" });
  let newsOf = "";

  function draw() {
    const conditions = { minMarketCap: chosen.minMarketCap[market], sort: "upside" };
    const recent = withinWindow(stocks, chosen.window, chosen.minFirms);
    const ranked = rankIndustries(selectStocks(recent, conditions), hasSectors ? chosen.by : "industry");
    paged(industries, ranked, INDUSTRY_PAGE_SIZE, ["산업", "종목 수", "상승여력"], (row) => industryRow(row, market));
    const found = selectStocks(recent, { ...conditions, industry });
    paged(list, found, STOCK_PAGE_SIZE, ["종목", "목표주가", "상승여력"], (stock) => stockRow(stock, currency));
    showNews(found.slice(0, NEWS_STOCKS));
  }

  function showNews(top) {
    const key = top.map(({ symbol }) => symbol).join();
    if (key === newsOf) return;
    newsOf = key;
    news.replaceChildren(pending(newsAbout(top), articleList));
  }

  function update(change) {
    change();
    draw();
  }

  draw();
  return [
    collectedNote(collected),
    staleNotice(is_stale),
    partialNotice(is_partial),
    card(
      "조건",
      el(
        "div",
        { class: "rules" },
        industrySelect(stocks, industry, (value) => (location.hash = address(market, value))),
        marketCapSelect(market, chosen.minMarketCap[market], (value) => update(() => (chosen.minMarketCap[market] = value))),
        windowSelect(chosen.window, (value) => update(() => (chosen.window = value))),
        firmCountSelect(chosen.minFirms, (value) => update(() => (chosen.minFirms = value))),
      ),
      el("p", { class: "terms" }, termLabel("상승여력"), termLabel("목표주가")),
    ),
    !industry &&
      card(
        "상승여력이 높은 산업",
        hasSectors && choices("묶는 단위", [["industry", "산업"], ["sector", "섹터"]], chosen.by, (by) => update(() => (chosen.by = by))),
        el("p", { class: "note" }, `속한 종목의 중앙값입니다. 종목이 ${MIN_STOCKS_TO_RANK}개보다 적은 산업은 뺐습니다.`),
        industries,
      ),
    card(industry ? `${industryName(industry)}에서 상승여력이 높은 종목` : "상승여력이 높은 종목", el("p", { class: "note" }, "상승여력 아래에 의견을 낸 증권사의 수와 발표한 기간을 적었습니다. 종목을 누르면 증권사별 발표일과 목표주가를 볼 수 있습니다."), list),
    card("관련 기사", el("p", { class: "note" }, `위 목록의 앞 ${NEWS_STOCKS}개 종목을 다룬 기사입니다.`), news),
  ].filter(Boolean);
}

function paged(slot, items, size, headers, toRow) {
  let shown = size;
  function draw() {
    slot.replaceChildren(
      items.length ? table(headers, items.slice(0, shown).map(toRow)) : el("p", {}, "조건에 맞는 결과가 없습니다."),
      ...(items.length > shown ? [el("button", { class: "plain", type: "button", onclick: more }, `더 보기 (${items.length - shown}개 남음)`)] : []),
    );
  }
  function more() {
    shown += size;
    draw();
  }
  draw();
}

function industryRow({ key, count, upside }, market) {
  return [el("a", { class: "stock-link", href: address(market, key) }, industryName(key)), `${count}개`, colored(upside)];
}

function stockRow({ symbol, name, industry, price: now, target, count, oldest, latest, upside }, currency) {
  return [
    el("a", { class: "stock-link", href: `#/stock/${symbol}` }, name, el("small", {}, [symbol, industry && industryName(industry)].filter(Boolean).join(" · "))),
    el("span", {}, price(target, currency), el("small", { class: "below" }, `현재 ${price(now, currency)}`)),
    el("span", {}, colored(upside), el("small", { class: "below" }, `증권사 ${count}곳`), el("small", { class: "below" }, dateRange(oldest, latest))),
  ];
}

function colored(ratio) {
  const text = change(ratio);
  return el("span", { class: direction(text) }, text);
}

/** 한 종목의 기사를 받지 못해도 나머지는 보여준다. 모두 실패하면 이유를 알린다. */
async function newsAbout(stocks) {
  const results = await Promise.allSettled(stocks.map(({ symbol }) => loadNews(symbol)));
  if (results.length && results.every(({ status }) => status === "rejected")) throw results[0].reason;
  const found = results.flatMap(({ value = [] }, index) => value.slice(0, NEWS_PER_STOCK).map((article) => ({ ...article, about: stocks[index].name })));
  const unique = [...new Map(found.map((article) => [article.url, article])).values()];
  return unique.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
