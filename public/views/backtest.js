/** 백테스트 화면: 여러 전략을 비교하고, 고른 전략의 거래를 자세히 본다. */

import { loadBacktest } from "../api.js";
import { isLocal } from "../config.js";
import { layers, line, timeChart } from "../chart.js";
import { card, choices, collectedNote, el, messageOf, staleNotice, table, termLabel, tile } from "../dom.js";
import { axisPrice, change, direction, number, percent } from "../format.js";
import { savedRules, saveRules } from "../storage.js";

const PERIODS = [["test", "검증 기간"], ["train", "학습 기간"]];
const REASONS = {
  signal: "매도 신호",
  stop_loss: "손절",
  take_profit: "익절",
  max_days: "기간 만료",
  holding: "보유 중",
};

export function backtestView(symbol, chart) {
  const results = el("div", { class: "stack" }, el("p", { class: "note" }, isLocal ? "지난 10년의 일봉으로 계산하는 중입니다." : "불러오는 중입니다."));
  const error = el("p", { class: "error", role: "alert" });
  const currency = chart.then((data) => data.currency);

  async function run(rules) {
    results.classList.add("is-loading");
    error.textContent = "";
    try {
      const [data, unit] = await Promise.all([loadBacktest(symbol, rules), currency]);
      results.replaceChildren(...resultSections(data, unit));
      saveRules(rules);
    } catch (failure) {
      error.textContent = messageOf(failure);
      results.replaceChildren();
    } finally {
      results.classList.remove("is-loading");
    }
  }

  run(savedRules());
  return el("div", { class: "stack" }, isLocal && rulesCard(run), error, results);
}

function rulesCard(run) {
  const rules = savedRules();
  const field = (name, label, unit) =>
    el("label", { class: "field" }, label, el("span", {}, el("input", { name, value: rules[name], inputmode: "decimal", placeholder: "사용 안 함", autocomplete: "off" }), unit));
  return card(
    termLabel("파는 조건"),
    el(
      "form",
      {
        class: "rules",
        onsubmit: (event) => {
          event.preventDefault();
          run(Object.fromEntries(new FormData(event.currentTarget)));
        },
      },
      field("stop_loss", "손절 기준", "% 하락"),
      field("take_profit", "익절 기준", "% 상승"),
      field("max_days", "최대 보유", "거래일"),
      el("button", { class: "btn", type: "submit" }, "다시 계산"),
    ),
  );
}

function resultSections(data, currency) {
  const detail = el("div");
  const show = (key) => detail.replaceChildren(strategyDetail(data, data.strategies.find((strategy) => strategy.key === key), currency));
  show(data.best_in_train);
  const rules = !isLocal && el("p", { class: "note" }, `최대 ${data.rules.max_days}거래일을 보유하고 손절과 익절 기준은 쓰지 않은 결과입니다. 파는 조건은 PC에서 바꿀 수 있습니다.`);
  return [collectedNote(data), rules, staleNotice(data.is_stale), comparison(data, show), detail].filter(Boolean);
}

/* ── 전략 비교 ──────────────────────────────────────────────── */

function comparison(data, onSelect) {
  const benchmark = data.benchmark.test.metrics;
  const better = data.strategies.filter(({ test }) => test.metrics.total_return > benchmark.total_return).length;
  const span = ({ dates }) => `${dates[0]} ~ ${dates.at(-1)}`;

  const rows = data.strategies.map((strategy) => {
    const { metrics } = strategy.test;
    const radio = el("input", { type: "radio", name: "strategy", checked: strategy.key === data.best_in_train, onchange: () => onSelect(strategy.key) });
    return [
      el("label", { class: "pick" }, radio, el("span", {}, strategy.name, el("small", {}, strategy.setting))),
      signed(strategy.train.metrics.total_return),
      signed(metrics.total_return),
      percent(metrics.max_drawdown),
      number(metrics.sharpe),
      percent(metrics.win_rate),
      el("span", {}, `${metrics.trades}회`, metrics.trades < data.min_trades_to_trust && el("small", { class: "few" }, "적음")),
    ];
  });
  rows.push([
    termLabel("단순 보유"),
    signed(data.benchmark.train.metrics.total_return),
    signed(benchmark.total_return),
    percent(benchmark.max_drawdown),
    number(benchmark.sharpe),
    "-",
    "-",
  ]);

  return card(
    "전략 비교",
    el("p", { class: "lead" }, better ? `검증 기간에 단순 보유보다 수익률이 높았던 전략은 ${data.strategies.length}개 중 ${better}개입니다.` : "검증 기간에 단순 보유보다 수익률이 높았던 전략이 없습니다."),
    el("p", { class: "note" }, termLabel("학습과 검증"), ` 학습 ${span(data.benchmark.train)}, 검증 ${span(data.benchmark.test)}`),
    table(["전략과 설정", "학습 수익률", "검증 수익률", termLabel("최대 낙폭"), termLabel("샤프 지수"), termLabel("승률"), "거래"], rows),
    el(
      "p",
      { class: "note" },
      `최대 낙폭부터 거래까지는 검증 기간의 값입니다. 거래가 ${data.min_trades_to_trust}회보다 적으면 우연일 가능성이 커서 '적음'으로 표시합니다. `,
      "한 종목의 과거 결과이므로 앞으로도 같다고 볼 수 없습니다.",
    ),
    el("p", { class: "note" }, termLabel("거래 비용"), ` ${costText(data.costs)}`),
  );
}

function costText({ commission, sell_tax: tax, slippage }) {
  const exact = (ratio) => `${Number((ratio * 100).toFixed(4))}%`;
  return `수수료 ${exact(commission)}, 매도 세금 ${exact(tax)}, 슬리피지 ${exact(slippage)}를 반영했습니다.`;
}

function signed(ratio) {
  const text = change(ratio);
  return el("span", { class: direction(text) }, text);
}

/* ── 고른 전략 ──────────────────────────────────────────────── */

function strategyDetail(data, strategy, currency) {
  const slot = el("div", { class: "stack" });
  const show = (period) => slot.replaceChildren(...periodDetail(strategy[period], data.benchmark[period], currency));
  show("test");
  return card(
    strategy.name,
    el("p", {}, strategy.description),
    el("p", { class: "note" }, `설정: ${strategy.setting}. 후보 ${strategy.tried}개 중 학습 기간의 샤프 지수가 가장 높은 것을 골랐습니다.`),
    choices("기간", PERIODS, "test", show),
    slot,
  );
}

function periodDetail(result, benchmark, currency) {
  const { metrics } = result;
  return [
    el(
      "div",
      { class: "tiles" },
      tile("수익률", signed(metrics.total_return), `단순 보유 ${change(benchmark.metrics.total_return)}`),
      tile("연평균 수익률", signed(metrics.annual_return), `단순 보유 ${change(benchmark.metrics.annual_return)}`),
      tile(termLabel("최대 낙폭"), percent(metrics.max_drawdown), `단순 보유 ${percent(benchmark.metrics.max_drawdown)}`),
      tile("평균 보유 기간", metrics.average_days === null ? "-" : `${Math.round(metrics.average_days)}거래일`, `전체 기간의 ${percent(metrics.exposure)} 동안 보유`),
    ),
    equityChart(result, benchmark),
    tradeTable(result.trades, currency),
  ];
}

function equityChart(result, benchmark) {
  const readout = el("dl", { class: "readout" });
  const strategyReturns = result.equity.map((value) => value - 1);
  const benchmarkReturns = benchmark.equity.map((value) => value - 1);
  const item = (key, name, value) => el("div", {}, el("dt", {}, key && el("i", { class: `key key--${key}` }), name), el("dd", {}, value));
  const chart = timeChart({
    dates: result.dates,
    label: "전략과 단순 보유의 누적 수익률. 방향키로 날짜를 옮길 수 있습니다.",
    panels: [
      {
        height: 220,
        values: [strategyReturns, benchmarkReturns],
        includeZero: true,
        format: (value) => `${Math.round(value * 100)}%`,
        draw: layers(line(benchmarkReturns, "line--second"), line(strategyReturns, "line--main")),
      },
    ],
    onHover: (index) =>
      readout.replaceChildren(
        item(null, "날짜", result.dates[index]),
        item("main", "전략", change(strategyReturns[index])),
        item("second", "단순 보유", change(benchmarkReturns[index])),
      ),
  });
  return el("div", {}, el("h3", {}, "누적 수익률"), readout, chart);
}

function tradeTable(trades, currency) {
  if (!trades.length) return el("p", { class: "note" }, "이 기간에는 거래가 없습니다.");
  const rows = trades.map((trade) => [
    trade.entry_date,
    axisPrice(trade.entry_price, currency),
    trade.exit_date ?? "-",
    trade.exit_price === null ? "-" : axisPrice(trade.exit_price, currency),
    signed(trade.profit),
    `${trade.days}일`,
    REASONS[trade.reason],
  ]);
  return el(
    "details",
    {},
    el("summary", {}, `거래 내역 ${trades.length}건 보기`),
    el("p", { class: "note" }, "가격은 배당을 반영해 조정한 값이라 당시의 실제 가격과 다를 수 있습니다. 수익률은 비용을 뺀 값입니다."),
    table(["산 날", "산 가격", "판 날", "판 가격", "수익률", "보유 거래일", "판 이유"], rows.reverse()),
  );
}
