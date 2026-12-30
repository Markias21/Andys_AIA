/** 종목 화면: 가격과 지표, 재무제표. 백테스트와 거래 미리보기는 다른 탭이다. */

import { loadAnalysts, loadChart, loadFinancials, loadNews, loadProfile } from "../api.js";
import { bars, candles, columns, dots, layers, line, namedGuides, timeChart } from "../chart.js";
import { articleList, card, choices, el, help, partialNotice, pending, staleNotice, table, termLabel, tile } from "../dom.js";
import { amount, axisPrice, change, count, dateRange, direction, number, percent, price, shortAmount, times } from "../format.js";
import { industryName } from "../industries.js";
import { DEFAULT_WINDOW, OPINION_WINDOWS } from "../stocks.js";
import { rememberStock } from "../storage.js";
import { supportLines, trendLines } from "../supports.js";
import { backtestView } from "./backtest.js";
import { favoriteButton } from "./favorites.js";
import { tradeView } from "./portfolio.js";

const RANGES = [[63, "3개월"], [126, "6개월"], [252, "1년"], [756, "3년"], [Infinity, "10년"]];
const DEFAULT_RANGE = 126;
const RECENT_DAYS = 20;

export function stockView(symbol, tab) {
  const chart = loadChart(symbol);
  const profile = loadProfile(symbol);
  profile.then(({ name, market }) => rememberStock({ symbol, name, market })).catch(() => undefined);

  const tabs = [
    ["", "종목 정보", () => overview(symbol, chart, profile)],
    ["backtest", "백테스트", () => backtestView(symbol, chart)],
    ["trade", "거래 미리보기", () => tradeView(symbol, chart, profile)],
  ];
  const [selected, , content] = tabs.find(([key]) => key === tab) ?? tabs[0];
  return el(
    "div",
    { class: "stack" },
    pending(Promise.all([chart, profile]), ([prices, info]) => heading(symbol, prices, info)),
    el(
      "nav",
      { class: "tabs", "aria-label": "종목 메뉴" },
      tabs.map(([key, name]) => el("a", { href: `#/stock/${symbol}${key && `/${key}`}`, "aria-current": key === selected ? "page" : null }, name)),
    ),
    content(),
  );
}

function heading(symbol, prices, info) {
  const close = prices.close.at(-1);
  const before = prices.close.at(-2);
  const difference = change(close / before - 1);
  const place = [info.market, symbol, info.sector && industryName(info.sector), info.industry && industryName(info.industry), info.is_etf && "ETF"];
  return el(
    "div",
    { class: "heading" },
    el("div", { class: "heading__name" }, el("h1", {}, info.name), favoriteButton(symbol, info.name)),
    el("p", { class: "note" }, place.filter(Boolean).join(" · ")),
    el(
      "p",
      { class: "heading__price" },
      el("strong", {}, price(close, prices.currency)),
      el("span", { class: direction(difference) }, difference),
      el("small", {}, `${prices.dates.at(-1)} 종가`),
    ),
    staleNotice(prices.is_stale),
  );
}

function overview(symbol, chart, profile) {
  const financials = loadFinancials(symbol);
  return el(
    "div",
    { class: "stack" },
    card("가격과 기술적 지표", pending(chart, priceSection)),
    card("투자 지표", pending(Promise.all([chart, profile, financials]), indicatorTiles)),
    card("애널리스트 전망", pending(loadAnalysts(symbol), analystSection)),
    card("관련 기사", pending(loadNews(symbol), articleList)),
    card("실적", pending(financials, financialSection)),
    card("기업 소개", pending(profile, ({ summary }) => el("p", { class: "summary", lang: summary ? "en" : "ko" }, summary ?? "제공되는 소개가 없습니다."))),
  );
}

/* ── 가격 ───────────────────────────────────────────────────── */

function priceSection(data) {
  const slot = el("div");
  const lines = supportLines(data);
  const trends = trendLines(data);
  const shown = { lines: true, trends: true };
  let days = DEFAULT_RANGE;
  const draw = () =>
    slot.replaceChildren(...priceChart(slice(data, days), shown.lines ? lines : [], shown.trends ? trends.map((trend) => slice(trend, days, data.dates.length)) : []));
  const toggle = (name, term) => {
    const onchange = (event) => {
      shown[name] = event.currentTarget.checked;
      draw();
    };
    return el("span", { class: "term" }, el("label", { class: "check" }, el("input", { type: "checkbox", checked: true, onchange }), term), help(term));
  };
  draw();
  return [
    el(
      "div",
      { class: "rules" },
      choices("기간", RANGES, days, (value) => {
        days = value;
        draw();
      }),
      toggle("lines", "지지선과 저항선"),
      toggle("trends", "추세선"),
    ),
    slot,
    supportNote(lines, data),
    trendNote(trends, data),
    recentTable(slice(data, RECENT_DAYS)),
  ];
}

const lineName = ({ isSupport }) => (isSupport ? "지지선" : "저항선");

/** 고른 기간의 차트에 보이지 않는 선도 있으므로 가격을 글로도 적는다. */
function supportNote(lines, { close, currency }) {
  if (!lines.length) return el("p", { class: "note" }, "최근 1년에 여러 번 방향을 바꾼 가격대가 없어 지지선과 저항선을 찾지 못했습니다.");
  const describe = (line) => `${lineName(line)} ${price(line.price, currency)} (${change(line.price / close.at(-1) - 1)}, ${line.touches}번)`;
  return el("p", { class: "note" }, `${lines.map(describe).join(" · ")}. 괄호는 지금 가격과의 차이와 최근 1년에 방향을 바꾼 횟수입니다.`);
}

function trendNote(trends, { close, currency }) {
  if (!trends.length) return el("p", { class: "note" }, "지금 가격 가까이에 추세선을 그을 만한 고점이나 저점이 없습니다.");
  const describe = ({ isLow, isConfirmed, touches, values, slope }) => {
    const now = values.at(-1);
    const count = touches.filter((price) => price !== null).length;
    return `${isLow ? "저점" : "고점"}을 이은 ${slope < 0 ? "내려가는" : "올라가는"} 선 ${price(now, currency)} (${change(now / close.at(-1) - 1)}, ${count}번${isConfirmed ? "" : ", 확인 전"})`;
  };
  return el("p", { class: "note" }, `${trends.map(describe).join(" · ")}. 가격은 선의 오늘 위치이고, 괄호는 지금 가격과의 차이와 닿은 횟수입니다.`);
}

function slice(data, days, length = data.dates.length) {
  const from = Math.max(0, length - days);
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Array.isArray(value) ? value.slice(from) : value]));
}

function priceChart(data, lines, trends) {
  const { currency } = data;
  const readout = el("dl", { class: "readout" });
  const averages = [["ma20", "20일선"], ["ma60", "60일선"], ["ma120", "120일선"]];
  const item = (name, value, key) => el("div", {}, el("dt", {}, key && el("i", { class: `key key--${key}` }), name), el("dd", {}, value));

  // 멀리 있는 선까지 넣으면 가격이 납작해지므로, 이 기간의 가격 범위에 든 선만 그린다.
  const [lowest, highest] = [Math.min(...data.low), Math.max(...data.high)];
  const drawn = lines
    .filter((line) => line.price >= lowest && line.price <= highest)
    .map((line) => ({ value: line.price, text: `${lineName(line)} ${axisPrice(line.price, currency)}`, className: line.isSupport ? "guide--support" : "guide--resistance" }));
  // 추세선은 오늘까지 이어져 보이도록 오늘의 위치를 가격 축에 넣는다.
  const ends = trends.map(({ values }) => values.at(-1));
  const [bottom, top] = [Math.min(lowest, ...ends), Math.max(highest, ...ends)];
  const inRange = (values) => values.map((value) => (value !== null && value >= bottom && value <= top ? value : null));
  const trendDraws = trends.flatMap(({ isLow, isConfirmed, touches, values }) => {
    const side = isLow ? "trend--low" : "trend--high";
    return [line(inRange(values), `trend ${side}${isConfirmed ? "" : " trend--unconfirmed"}`), dots(touches, side)];
  });
  const chart = timeChart({
    dates: data.dates,
    label: `${data.dates[0]}부터 ${data.dates.at(-1)}까지의 가격과 거래량, RSI, MACD. 방향키로 날짜를 옮길 수 있습니다.`,
    panels: [
      {
        height: 260,
        values: [data.high, data.low, ...averages.map(([key]) => data[key]), ends],
        format: (value) => axisPrice(value, currency),
        draw: layers(namedGuides(drawn, data.dates.length), candles(data), ...averages.map(([key]) => line(data[key], `line--${key}`)), ...trendDraws),
      },
      { title: "거래량", height: 56, values: [data.volume], includeZero: true, format: shortCount, draw: bars(data.volume, "volume") },
      { title: "RSI", height: 80, range: [0, 100], ticks: [30, 70], format: count, draw: line(data.rsi, "line--main") },
      {
        title: "MACD",
        height: 80,
        values: [data.macd, data.macd_signal],
        includeZero: true,
        format: (value) => axisPrice(value, currency),
        draw: layers(line(data.macd, "line--main"), line(data.macd_signal, "line--second")),
      },
    ],
    onHover: (index) => {
      const at = (key) => data[key][index];
      readout.replaceChildren(
        item("날짜", data.dates[index]),
        item("시가", axisPrice(at("open"), currency)),
        item("고가", axisPrice(at("high"), currency)),
        item("저가", axisPrice(at("low"), currency)),
        item("종가", axisPrice(at("close"), currency)),
        item("거래량", count(at("volume"))),
        ...averages.map(([key, name]) => item(name, at(key) === null ? "-" : axisPrice(at(key), currency), key)),
        item("RSI", number(at("rsi")), "main"),
        item("MACD", number(at("macd")), "main"),
        item("시그널", number(at("macd_signal")), "second"),
      );
    },
  });
  return [
    el("p", { class: "terms" }, termLabel("이동평균선"), termLabel("RSI"), termLabel("MACD")),
    readout,
    chart,
  ];
}

function shortCount(value) {
  if (value >= 1e8) return `${number(value / 1e8)}억`;
  return value >= 1e4 ? `${count(value / 1e4)}만` : count(value);
}

function recentTable(data) {
  const { currency } = data;
  const rows = data.dates.map((date, index) => [
    date,
    ...["open", "high", "low", "close"].map((key) => axisPrice(data[key][index], currency)),
    count(data.volume[index]),
    number(data.rsi[index]),
  ]);
  return el(
    "details",
    {},
    el("summary", {}, `최근 ${rows.length}일 표로 보기`),
    table(["날짜", "시가", "고가", "저가", "종가", "거래량", "RSI"], rows.reverse()),
  );
}

/* ── 투자 지표와 실적 ───────────────────────────────────────── */

function indicatorTiles([prices, info, financials]) {
  // 실적이 먼저 나오고 부채와 자본은 나중에 채워지는 분기가 있다.
  const latest = [...financials.annual, ...financials.quarterly].findLast((period) => debtRatio(period) !== null);
  const range = `${axisPrice(prices.low_52w, prices.currency)} ~ ${axisPrice(prices.high_52w, prices.currency)}`;
  const position = (prices.close.at(-1) - prices.low_52w) / (prices.high_52w - prices.low_52w);
  return el(
    "div",
    { class: "tiles" },
    tile(termLabel("시가총액"), amount(info.market_cap, info.currency)),
    tile(termLabel("PER"), times(info.per)),
    tile(termLabel("PBR"), times(info.pbr)),
    tile(termLabel("ROE"), percent(info.roe)),
    tile(termLabel("부채비율"), percent(debtRatio(latest)), latest && `${latest.period} 기준`),
    tile(termLabel("배당수익률"), info.dividend_yield === null ? "-" : `${number(info.dividend_yield)}%`),
    tile(termLabel("베타"), number(info.beta), `${info.beta_benchmark} 대비`),
    tile(termLabel("52주 범위"), range, `최저가에서 ${percent(position)} 위치`),
  );
}

function analystSection(found) {
  if (!found?.opinions.length) return el("p", { class: "note" }, "최근 6개월 안에 목표주가를 낸 증권사를 찾지 못했습니다. ETF에는 목표주가가 없습니다.");
  const slot = el("div", { class: "stack" });
  const show = (days) => slot.replaceChildren(...opinionsWithin(found, days));
  // 최근 3개월의 의견이 없으면 있는 기간을 먼저 보여준다.
  const first = found.windows[DEFAULT_WINDOW] ? DEFAULT_WINDOW : OPINION_WINDOWS.at(-1)[0];
  show(first);
  return [partialNotice(found.is_partial), choices("의견이 나온 시기", OPINION_WINDOWS, first, show), slot].filter(Boolean);
}

function opinionsWithin({ currency, price: now, windows, opinions }, days) {
  const summary = windows[days];
  if (!summary) return [el("p", { class: "note" }, "이 기간에 나온 목표주가가 없습니다.")];
  const colored = (ratio) => el("span", { class: direction(change(ratio)) }, change(ratio));
  return [
    el(
      "div",
      { class: "tiles" },
      tile(termLabel("상승여력"), colored(summary.upside), `현재 ${price(now, currency)}`),
      tile(termLabel("목표주가"), price(summary.target, currency), `증권사 ${summary.count}곳의 중앙값`),
      tile("목표주가 범위", `${axisPrice(summary.low, currency)} ~ ${axisPrice(summary.high, currency)}`),
      tile("발표일", dateRange(summary.oldest, summary.latest)),
    ),
    el(
      "div",
      { class: "listing" },
      table(
        ["증권사", "발표일", "목표주가", "상승여력", termLabel("투자의견")],
        opinions.slice(0, summary.count).map(({ firm, date, target, upside, rating, url }) => [
          url ? el("a", { href: url, target: "_blank", rel: "noopener" }, firm) : firm,
          date,
          price(target, currency),
          colored(upside),
          rating ?? "-",
        ]),
      ),
    ),
    el("p", { class: "note" }, currency === "KRW"
      ? "네이버 증권에 올라온 증권사 리포트에서 증권사마다 가장 최근 값만 썼습니다. 증권사를 누르면 리포트를 볼 수 있습니다. 이곳에 리포트를 올리지 않는 증권사는 빠져 있습니다."
      : "야후 파이낸스가 모은 증권사별 의견에서 증권사마다 가장 최근 값만 썼습니다."),
  ];
}

function debtRatio(period) {
  return period?.liabilities != null && period.equity > 0 ? period.liabilities / period.equity : null;
}

function financialSection(financials) {
  if (!financials.annual.length && !financials.quarterly.length) {
    return el("p", { class: "note" }, "재무제표가 없는 종목입니다. ETF는 재무제표를 내지 않습니다.");
  }
  const slot = el("div", { class: "stack" });
  const show = (key) => slot.replaceChildren(...financialPeriods(financials[key], financials.currency));
  show("annual");
  return [choices("기간 단위", [["annual", "연간"], ["quarterly", "분기"]], "annual", show), slot];
}

function financialPeriods(periods, currency) {
  if (!periods.length) return [el("p", { class: "note" }, "제공되는 실적이 없습니다.")];
  const charts = [["매출", "revenue"], ["영업이익", "operating_income"], ["순이익", "net_income"]]
    // 은행과 보험사처럼 영업이익을 따로 내지 않는 회사도 있다.
    .filter(([, key]) => periods.some((period) => period[key] !== null))
    .map(([title, key]) => columns(title, periods.map((period) => ({ name: period.period.slice(2).replace("-", "."), value: period[key] })), shortAmount));
  const margin = ({ revenue, operating_income: income }) => (revenue > 0 && income !== null ? income / revenue : null);
  const row = (name, value) => [name, ...periods.map(value)];
  return [
    el("p", { class: "note" }, `금액의 단위는 ${currency === "KRW" ? "원" : currency === "USD" ? "달러" : currency}입니다.`),
    el("div", { class: "column-charts" }, charts),
    table(
      ["항목", ...periods.map(({ period }) => period)],
      [
        row("매출", ({ revenue }) => shortAmount(revenue)),
        row("영업이익", ({ operating_income: value }) => shortAmount(value)),
        row(termLabel("영업이익률"), (period) => percent(margin(period))),
        row("순이익", ({ net_income: value }) => shortAmount(value)),
        row("자본", ({ equity }) => shortAmount(equity)),
        row(termLabel("부채비율"), (period) => percent(debtRatio(period))),
      ],
    ),
  ];
}
