/** 금 괴리율: 지금 수준, 추이, 역대 기록. */

import { loadGold } from "../api.js";
import { guides, layers, line, timeChart } from "../chart.js";
import { card, choices, collectedNote, el, pending, staleNotice, table, termLabel, tile } from "../dom.js";
import { change, direction, measure, pointChange, price } from "../format.js";
import { GLOSSARY } from "../glossary.js";
import { levelBadge } from "./levels.js";

const RANGES = [[126, "6개월"], [252, "1년"], [756, "3년"], [Infinity, "10년"]];
const DEFAULT_RANGE = 252;
const MIN_RUNS_TO_TRUST = 10;

const MEANINGS = {
  very_high: "국내 금이 국제 가격보다 이례적으로 비쌉니다. 과거에는 국제 금이 그대로여도 괴리율이 줄면서 국내 금이 크게 내린 경우가 많았습니다.",
  high: "국내 금이 평소보다 비쌉니다. 괴리율이 평소로 돌아가면 그만큼 국내 금의 수익이 줄어듭니다.",
  normal: "국내 금과 국제 금의 차이가 평소 범위 안에 있습니다.",
  low: "국내 금이 평소보다 쌉니다. 다만 두 시장의 마감 시각이 달라 하루 이틀 만에 사라지는 차이일 때가 많습니다.",
  very_low: "국내 금이 국제 가격보다 이례적으로 쌉니다. 다만 과거에는 대부분 며칠 안에 사라졌고, 국제 금이 내리면서 차이가 없어진 경우도 많았습니다.",
};

export function goldView() {
  return el(
    "div",
    { class: "stack" },
    el("a", { class: "back", href: "#/" }, "← 시장 지표"),
    el("h1", {}, "금 괴리율"),
    pending(loadGold(), (data) => [collectedNote(data), staleNotice(data.is_stale), now(data), trends(data), records(data), aftermath(data), guide()].filter(Boolean)),
  );
}

const points = (value) => `${pointChange(value)}%`;

function now(data) {
  const gap = data.krx - data.fair;
  return card(
    "지금 수준",
    el("p", { class: "lead" }, levelBadge(data.level), ` ${MEANINGS[data.level]}`),
    el(
      "div",
      { class: "tiles" },
      tile(termLabel("금 괴리율"), points(data.premium), `${data.date} 종가 기준`),
      tile("지난 10년과 비교", position(data.rank), `평소(중앙값) ${points(data.thresholds.median)}`),
      tile("국내 금 (1g)", price(data.krx, "KRW"), `국제 가격보다 ${price(Math.abs(gap), "KRW")} ${gap >= 0 ? "비쌈" : "쌈"}`),
      tile("국제 금 (1g 환산)", price(data.fair, "KRW"), `1온스 ${price(data.gold, "USD")}, 환율 ${measure(data.usd_krw, "원")}`),
    ),
    el("p", { class: "note" }, `최근 ${data.average_days}거래일 평균은 ${points(data.average)}입니다. 하루 값은 시차 때문에 1%p 안팎으로 흔들리므로 평균과 함께 보세요.`),
  );
}

function position(rank) {
  const isUpper = rank >= 0.5;
  const share = Math.max((isUpper ? 1 - rank : rank) * 100, 0.1);
  return `${isUpper ? "상위" : "하위"} ${share < 1 ? share.toFixed(1) : Math.round(share)}%`;
}

/* ── 추이 ───────────────────────────────────────────────────── */

function trends(data) {
  const slot = el("div");
  const show = (days) => slot.replaceChildren(...chart(data, days));
  show(DEFAULT_RANGE);
  return card("추이", choices("기간", RANGES, DEFAULT_RANGE, show), slot);
}

function chart({ history, thresholds }, days) {
  const from = Math.max(history.dates.length - days, 0);
  const [dates, premium, krx, fair] = ["dates", "premium", "krx", "fair"].map((name) => history[name].slice(from));
  const limits = [thresholds.very_low, thresholds.very_high];
  const readout = el("dl", { class: "readout" });
  const item = (name, value, key) => el("div", {}, el("dt", {}, key && el("i", { class: `key key--${key}` }), name), el("dd", {}, value));
  return [
    readout,
    timeChart({
      dates,
      label: `${dates[0]}부터 ${dates.at(-1)}까지의 금 괴리율과 국내외 금 가격. 방향키로 날짜를 옮길 수 있습니다.`,
      panels: [
        {
          title: "괴리율 (%)",
          height: 200,
          values: [premium, limits],
          includeZero: true,
          format: (value) => measure(value, ""),
          draw: layers(guides(limits, dates.length), line(premium, "line--main")),
        },
        {
          title: "금 1g (원)",
          height: 180,
          values: [krx, fair],
          format: (value) => measure(value, ""),
          draw: layers(line(fair, "line--second"), line(krx, "line--main")),
        },
      ],
      onHover: (index) =>
        readout.replaceChildren(
          item("날짜", dates[index]),
          item("괴리율", points(premium[index])),
          item("국내 금", price(krx[index], "KRW"), "main"),
          item("국제 금", price(fair[index], "KRW"), "second"),
        ),
    }),
    el("p", { class: "note" }, `점선은 '매우 높음'(${points(thresholds.very_high)} 이상)과 '매우 낮음'(${points(thresholds.very_low)} 이하)의 기준입니다.`),
  ];
}

/* ── 역대 기록 ──────────────────────────────────────────────── */

function records({ episodes }) {
  const slot = el("div", { class: "slot listing" });
  const show = (key) => slot.replaceChildren(episodeTable(episodes[key]));
  show("high");
  return card(
    "역대 괴리율이 컸던 시기",
    choices("방향", [["high", "국내가 비쌌을 때"], ["low", "국내가 쌌을 때"]], "high", show),
    el("p", { class: "note" }, "괴리율이 가장 컸던 날부터 평소 수준으로 돌아온 날까지, 걸린 거래일(회복)과 그동안 국내 금, 국제 금(원화 기준)이 움직인 정도입니다."),
    slot,
  );
}

function episodeTable(rows) {
  if (!rows.length) return el("p", { class: "note" }, "해당하는 시기가 없습니다.");
  return table(
    ["가장 컸던 날", "괴리율", "회복", "국내 금", "국제 금"],
    rows.map(({ peak, premium, days, krx, fair }) => [peak, points(premium), days === null ? "진행 중" : `${days}일`, colored(krx), colored(fair)]),
  );
}

function aftermath({ outcomes }) {
  const slot = el("div", { class: "slot listing" });
  const horizons = outcomes[0].after.map(({ horizon }) => horizon);
  const show = (horizon) => slot.replaceChildren(outcomeTable(outcomes, horizon));
  show(horizons[0]);
  return card(
    "수준별로 그 뒤 어떻게 움직였나",
    choices("기간", horizons.map((horizon) => [horizon, `${horizon}거래일 뒤`]), horizons[0], show),
    el("p", { class: "note" }, "지난 10년의 중앙값이고, 국제 금은 원화로 바꾼 값입니다. 국내 금의 수익이 국제 금보다 낮으면 괴리율이 줄어 손해를 본 것입니다."),
    slot,
    el("p", { class: "note" }, "사례는 한 달 넘게 떨어진 시기만 따로 센 횟수입니다. 수준의 기준을 전체 기간의 값으로 정했으므로 앞으로도 똑같이 된다고 볼 수는 없습니다."),
  );
}

function outcomeTable(outcomes, horizon) {
  const rows = outcomes.toReversed().map(({ level, days, runs, after }) => {
    const { krx, fair } = after.find((item) => item.horizon === horizon);
    // '보통'은 거의 이어져 있어 횟수로 세는 것이 의미가 없다.
    const cases = level === "normal" ? `${days.toLocaleString("ko-KR")}일` : el("span", {}, `${runs}번`, runs < MIN_RUNS_TO_TRUST && el("small", { class: "few" }, "적음"));
    return [levelBadge(level), cases, colored(krx), colored(fair)];
  });
  return table(["수준", "사례", "국내 금", "국제 금"], rows);
}

function colored(ratio) {
  const text = change(ratio);
  return el("span", { class: direction(text) }, text);
}

const guide = () => card("금 괴리율이란", el("div", { class: "summary" }, GLOSSARY["금 괴리율"].map((text) => el("p", {}, text))));
