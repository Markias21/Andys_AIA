/** 시장 지표: 첫 화면의 요약 표와 지표 하나의 추이. */

import { loadMarket, loadMarketSeries } from "../api.js";
import { line, sparkline, timeChart } from "../chart.js";
import { card, choices, collectedNote, el, help, pending, staleNotice } from "../dom.js";
import { change, direction, measure, pointChange } from "../format.js";
import { GLOSSARY } from "../glossary.js";
import { isExtreme, levelBadge, LEVELS } from "./levels.js";

const RANGES = [[0.5, "6개월"], [1, "1년"], [3, "3년"], [10, "10년"]];
const DEFAULT_YEARS = 1;
const MONTHLY_DEFAULT_YEARS = 10; // 한 달에 하나뿐이어서 1년으로는 흐름을 보기 어렵다
const DAYS_PER_YEAR = 365.25;
const DAY_MS = 24 * 60 * 60 * 1000;

/* ── 요약 ───────────────────────────────────────────────────── */

export function marketGroups() {
  return pending(
    loadMarket(),
    ({ indicators, ...collected }) => {
      const groups = Map.groupBy(indicators, ({ group }) => group);
      return [
        collectedNote(collected),
        staleNotice(indicators.some((indicator) => indicator.is_stale)),
        ...indicators.filter(({ level }) => isExtreme(level)).map(alarm),
        el("div", { class: "groups" }, [...groups].map(([name, items]) => card(name, groupTable(items)))),
      ].filter(Boolean);
    },
    "시장 지표를 불러오는 중입니다.",
  );
}

/** 드문 수준이면 표를 살펴보지 않아도 알 수 있게 맨 위에 알린다. */
const alarm = ({ key, name, value, unit, level, date }) =>
  el("a", { class: "warning", href: `#/market/${key}` }, `${name} ${LEVELS[level]}: ${measure(value, unit)} (${date}). 눌러서 자세히 보기`);

function groupTable(indicators) {
  const headers = ["지표", "현재", "전일", "1개월", "1년", "1년 추이"];
  return el(
    "div",
    { class: "table-wrap" },
    el(
      "table",
      { class: "market" },
      el("thead", {}, el("tr", {}, headers.map((header) => el("th", { scope: "col" }, header)))),
      el("tbody", {}, indicators.map(row)),
    ),
  );
}

function row(indicator) {
  const { key, name, term, unit, error } = indicator;
  const title = el("span", { class: "term" }, el("a", { href: `#/market/${key}` }, name), term && help(term), indicator.level && levelBadge(indicator.level));
  if (error) return el("tr", {}, el("td", {}, title), el("td", { colspan: 5 }, el("span", { class: "note" }, error)));
  return el(
    "tr",
    {},
    el("td", {}, title, el("small", {}, dateNote(indicator))),
    el("td", { class: "market__value" }, measure(indicator.value, unit)),
    [indicator.day, indicator.month, indicator.year].map((value) => changeCell(value, indicator.is_rate)),
    el("td", {}, sparkline(indicator.spark)),
  );
}

/** 금리와 물가는 비율이 아니라 차이(%p)로 적는다. 좁은 화면에서는 단위를 감춘다. */
function changeCell(value, isRate) {
  const text = isRate ? pointChange(value) : change(value);
  return el("td", { class: direction(text) }, text, isRate && value !== null && el("span", { class: "unit" }, "%p"));
}

function dateNote({ date, frequency }) {
  if (frequency === "monthly") return `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`;
  return frequency === "step" ? `${date}부터` : date;
}

/* ── 지표 하나 ──────────────────────────────────────────────── */

export function indicatorView(key) {
  return el(
    "div",
    { class: "stack" },
    el("a", { class: "back", href: "#/" }, "← 시장 지표"),
    pending(loadMarketSeries(key), detail),
  );
}

function detail(series) {
  const slot = el("div");
  const show = (years) => slot.replaceChildren(...trend(series, years));
  const initial = series.frequency === "monthly" ? MONTHLY_DEFAULT_YEARS : DEFAULT_YEARS;
  show(initial);
  return card(
    `${series.group} · ${series.name}`,
    series.term && el("div", { class: "summary" }, GLOSSARY[series.term].map((text) => el("p", {}, text))),
    choices("기간", RANGES, initial, show),
    slot,
  );
}

function trend(series, years) {
  const from = new Date(Date.parse(series.dates.at(-1)) - years * DAYS_PER_YEAR * DAY_MS).toISOString().slice(0, 10);
  const start = Math.max(series.dates.findIndex((date) => date >= from), 0);
  const dates = series.dates.slice(start);
  const values = series.values.slice(start);
  const readout = el("dl", { class: "readout" });
  const item = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value));
  const difference = (value) => (series.is_rate ? `${pointChange(value - values[0])}%p` : change(value / values[0] - 1));

  const chart = timeChart({
    dates,
    label: `${dates[0]}부터 ${dates.at(-1)}까지의 ${series.name}. 방향키로 날짜를 옮길 수 있습니다.`,
    panels: [{ height: 280, values: [values], format: (value) => measure(value, ""), draw: line(values, "line--main") }],
    onHover: (index) =>
      readout.replaceChildren(
        item("날짜", series.frequency === "monthly" ? dates[index].slice(0, 7) : dates[index]),
        item("값", measure(values[index], series.unit)),
        item("기간 첫날 대비", difference(values[index])),
      ),
  });
  const isShort = start === 0 && Date.parse(dates[0]) - Date.parse(from) > 31 * DAY_MS;
  return [readout, chart, isShort && el("p", { class: "note" }, `${dates[0]} 이후의 값만 제공됩니다.`)].filter(Boolean);
}
