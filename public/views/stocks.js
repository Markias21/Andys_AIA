/** 종목 찾기: 산업별 종목 목록. */

import { loadStocks } from "../api.js";
import { card, choices, collectedNote, el, pending, staleNotice, table, termLabel } from "../dom.js";
import { change, direction, percent, shortAmount } from "../format.js";
import { industryName, SECTORS } from "../industries.js";
import { DEFAULT_MIN_MARKET_CAP, MARKETS, MIN_MARKET_CAPS, selectStocks, SORTS } from "../stocks.js";

const PAGE_SIZE = 50;

// 종목을 보고 돌아왔을 때 고른 조건이 남아 있도록 화면 밖에 둔다.
const chosen = { minMarketCap: { ...DEFAULT_MIN_MARKET_CAP }, hideLosses: false, sort: SORTS[0][0] };

const address = (market, industry) => `#/stocks/${market}${industry ? `/${encodeURIComponent(industry)}` : ""}`;

export function stocksView(market = "kr", industry = "") {
  const isKnown = MARKETS.some(([key]) => key === market);
  const current = isKnown ? market : "kr";
  return el(
    "div",
    { class: "stack" },
    el("h1", {}, "종목 찾기"),
    choices("시장", MARKETS, current, (next) => (location.hash = address(next))),
    pending(loadStocks(current), (data) => listing(data, current, industry), "종목 목록을 불러오는 중입니다. 처음에는 1분쯤 걸릴 수 있습니다."),
  );
}

function listing({ stocks, currency, is_stale, ...collected }, market, wanted) {
  let industry = stocks.some((stock) => stock.industry === wanted || stock.sector === wanted) ? wanted : "";
  let shown = PAGE_SIZE;
  const results = el("div", { class: "slot listing" });

  function draw() {
    const found = selectStocks(stocks, { ...chosen, industry, minMarketCap: chosen.minMarketCap[market] });
    const rows = found.slice(0, shown).map((stock) => row(stock, currency));
    results.replaceChildren(
      el("p", { class: "note", role: "status" }, `${found.length.toLocaleString("ko-KR")}개 종목`),
      rows.length ? table(["종목", ...SORTS.map(([, text]) => text)], rows) : el("p", {}, "조건에 맞는 종목이 없습니다."),
      ...(found.length > shown ? [el("button", { class: "plain", type: "button", onclick: more }, "더 보기")] : []),
    );
  }

  function more() {
    shown += PAGE_SIZE;
    draw();
  }

  function update(change) {
    change();
    shown = PAGE_SIZE;
    draw();
  }

  function pickIndustry(value) {
    industry = value;
    // 뒤로 가기로 돌아왔을 때 같은 산업이 보이도록 주소만 바꾼다.
    history.replaceState(null, "", address(market, industry));
  }

  draw();
  return [
    collectedNote(collected),
    staleNotice(is_stale),
    card(
      "조건",
      el(
        "div",
        { class: "rules" },
        select("산업", industryOptions(stocks, industry), (value) => update(() => pickIndustry(value))),
        select(
          "최소 시가총액",
          MIN_MARKET_CAPS[market].map(([value, text]) => option(value, text, value === chosen.minMarketCap[market])),
          (value) => update(() => (chosen.minMarketCap[market] = Number(value))),
        ),
        el(
          "label",
          { class: "check" },
          el("input", { type: "checkbox", checked: chosen.hideLosses, onchange: ({ target }) => update(() => (chosen.hideLosses = target.checked)) }),
          "영업적자 빼기",
        ),
      ),
      el("div", { class: "field" }, "높은 순서", choices("정렬", SORTS, chosen.sort, (key) => update(() => (chosen.sort = key)))),
    ),
    card("종목", el("p", { class: "terms" }, SORTS.map(([, text]) => termLabel(text))), results),
  ].filter(Boolean);
}

function row({ symbol, name, industry, market_cap, revenue_growth, operating_margin }, currency) {
  const growth = change(revenue_growth);
  return [
    el("a", { class: "stock-link", href: `#/stock/${symbol}` }, name, el("small", {}, [symbol, industryName(industry)].filter(Boolean).join(" · "))),
    `${currency === "USD" ? "$" : ""}${shortAmount(market_cap)}`,
    el("span", { class: direction(growth) }, growth),
    percent(operating_margin),
  ];
}

/** 섹터가 있는 시장(미국)은 섹터로 묶고, 섹터 전체도 고를 수 있게 한다. */
function industryOptions(stocks, selected) {
  const byName = (a, b) => industryName(a).localeCompare(industryName(b), "ko");
  const names = (items) => [...new Set(items.map(({ industry }) => industry).filter(Boolean))].sort(byName);
  const item = (name, text = industryName(name)) => option(name, text, name === selected);
  const sectors = Object.keys(SECTORS).filter((sector) => stocks.some((stock) => stock.sector === sector));
  const items = sectors.length
    ? sectors.map((sector) =>
        el(
          "optgroup",
          { label: industryName(sector) },
          item(sector, `${industryName(sector)} 전체`),
          names(stocks.filter((stock) => stock.sector === sector)).map((name) => item(name)),
        ),
      )
    : names(stocks).map((name) => item(name));
  return [option("", "전체", !selected), ...items];
}

const option = (value, text, selected) => el("option", { value, selected }, text);

function select(label, options, onSelect) {
  return el("label", { class: "field" }, label, el("select", { onchange: ({ target }) => onSelect(target.value) }, options));
}
