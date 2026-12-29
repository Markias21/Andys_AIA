/** 백테스트 화면: 여러 전략을 비교하고, 고른 전략의 거래를 자세히 본다. */

import { loadBacktest, loadPortfolio } from "../api.js";
import { isLocal } from "../config.js";
import { layers, line, timeChart } from "../chart.js";
import { card, collectedNote, el, messageOf, staleNotice, table, termLabel, tile } from "../dom.js";
import { axisPrice, change, dateRange, direction, number, percent, shareOf, won } from "../format.js";
import { savedAssets, savedRules, saveAssets, saveRules } from "../storage.js";
import { isSignedIn } from "../supabase.js";

const FOLLOW = "follow";
const FOLLOW_DESCRIPTION = "1년마다 그때까지의 성과가 가장 좋았던 전략과 설정을 골라 따라갔을 때의 결과입니다. 지금 가장 좋아 보이는 전략을 골라 쓰는 것과 가장 비슷합니다.";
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

  async function run(rules, isChanged = false) {
    results.classList.add("is-loading");
    error.textContent = "";
    try {
      const [data, unit] = await Promise.all([loadBacktest(symbol, rules), currency]);
      results.replaceChildren(...resultSections(data, unit));
      // 고른 적이 없으면 저장하지 않아야 기본값을 바꿨을 때 따라간다.
      if (isChanged) saveRules(rules);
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
          run(Object.fromEntries(new FormData(event.currentTarget)), true);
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
  const studies = [{ ...data.follow, key: FOLLOW, name: "1위 전략 따라가기", description: FOLLOW_DESCRIPTION }, ...data.strategies];
  const show = (key) => detail.replaceChildren(strategyDetail(data, studies.find((study) => study.key === key), currency));
  show(FOLLOW);
  const rules = !isLocal && el("p", { class: "note" }, `파는 조건: ${rulesText(data.rules)}. PC에서 바꿀 수 있습니다.`);
  return [collectedNote(data), rules, staleNotice(data.is_stale), positionCard(data), comparison(data, studies, show), detail].filter(Boolean);
}

function rulesText({ stop_loss: stopLoss, take_profit: takeProfit, max_days: maxDays }) {
  return [stopLoss && `손절 -${percent(stopLoss)}`, takeProfit && `익절 +${percent(takeProfit)}`, maxDays && `최대 ${maxDays}거래일 보유`].filter(Boolean).join(", ") || "없음";
}

/* ── 투자 금액 ──────────────────────────────────────────────── */

function positionCard({ position }) {
  if (!position) return card(termLabel("투자 금액"), el("p", { class: "note" }, "과거 자료가 짧아 계산하지 못했습니다."));
  const { risk_limit: limit, loss, entries, max_days: days, weight_percent: weight } = position;
  const amount = el("strong", {});
  const show = (text) => {
    amount.textContent = text.trim() ? (shareOf(text, weight) ?? "숫자만 입력해 주세요.") : "-";
  };
  const input = el("input", {
    value: savedAssets(),
    inputmode: "numeric",
    placeholder: "예: 10,000,000",
    autocomplete: "off",
    oninput: () => {
      show(input.value);
      saveAssets(input.value);
    },
  });
  show(input.value);
  const source = el("span", {}, "액티브 자산 (이 기기에만 저장)");
  if (isSignedIn()) {
    // 잔고를 읽지 못하면 직접 적은 금액을 그대로 쓴다.
    loadPortfolio()
      .then(({ portfolio }) => {
        if (!portfolio?.total) return;
        input.value = won(portfolio.total).replace("원", "");
        source.textContent = "액티브 자산 (PIA의 잔고)";
        show(input.value);
      })
      .catch(() => undefined);
  }
  return card(
    termLabel("투자 금액"),
    el("p", { class: "lead" }, `이 종목에는 액티브 자산의 ${weight}%까지 넣을 수 있습니다.`),
    el("p", { class: "note" }, `과거 ${entries}번의 시점에 사서 최대 ${days}거래일 보유했다면, 나빴던 5%에서는 평균 ${percent(loss)}를 잃었다고 봅니다. 그때도 손실이 액티브 자산의 ${percent(limit)}를 넘지 않는 비중입니다.`),
    el(
      "div",
      { class: "rules" },
      el("label", { class: "field" }, source, el("span", {}, input, "원")),
      el("p", { class: "field", role: "status" }, "최대 투자 금액", amount),
    ),
  );
}

/* ── 전략 비교 ──────────────────────────────────────────────── */

function comparison(data, studies, onSelect) {
  const { metrics: benchmark, dates } = data.benchmark;
  const better = data.strategies.filter(({ metrics }) => metrics.total_return > benchmark.total_return).length;
  const years = data.follow.folds.length;

  const rows = studies.map(({ key, name, setting, wins, metrics }) => {
    const radio = el("input", { type: "radio", name: "strategy", checked: key === FOLLOW, onchange: () => onSelect(key) });
    return [
      el("label", { class: "pick" }, radio, el("span", {}, name, el("small", {}, `지금은 ${setting}`))),
      signed(metrics.total_return),
      `${years}번 중 ${wins}번`,
      percent(metrics.max_drawdown),
      number(metrics.sharpe),
      percent(metrics.win_rate),
      el("span", {}, `${metrics.trades}회`, metrics.trades < data.min_trades_to_trust && el("small", { class: "few" }, "적음")),
    ];
  });
  rows.push([termLabel("단순 보유"), signed(benchmark.total_return), "-", percent(benchmark.max_drawdown), number(benchmark.sharpe), "-", "-"]);

  return card(
    "전략 비교",
    el("p", { class: "lead" }, better ? `단순 보유보다 수익률이 높았던 전략은 ${data.strategies.length}개 중 ${better}개입니다.` : "단순 보유보다 수익률이 높았던 전략이 없습니다."),
    el("p", { class: "note" }, termLabel("걸어가며 검증"), ` ${dates[0]} ~ ${dates.at(-1)}, 1년마다 설정을 다시 골라 ${years}번 검증했습니다.`),
    table(["전략과 설정", "검증 수익률", "보유보다 나은 해", termLabel("최대 낙폭"), termLabel("샤프 지수"), termLabel("승률"), "거래"], rows),
    el(
      "p",
      { class: "note" },
      `거래가 ${data.min_trades_to_trust}회보다 적으면 우연일 가능성이 커서 '적음'으로 표시합니다. 이 표에서 가장 좋은 전략을 고르면 결과를 보고 고른 것이라 실제보다 좋아 보입니다. `,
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

function strategyDetail({ benchmark }, study, currency) {
  const { metrics } = study;
  return card(
    study.name,
    el("p", {}, study.description),
    el("p", { class: "note" }, `지금까지의 과거로 고르면 ${study.setting}입니다. 후보 ${study.tried}개 중 샤프 지수가 가장 높습니다.`),
    el(
      "div",
      { class: "tiles" },
      tile("검증 수익률", signed(metrics.total_return), `단순 보유 ${change(benchmark.metrics.total_return)}`),
      tile("연평균 수익률", signed(metrics.annual_return), `단순 보유 ${change(benchmark.metrics.annual_return)}`),
      tile(termLabel("최대 낙폭"), percent(metrics.max_drawdown), `단순 보유 ${percent(benchmark.metrics.max_drawdown)}`),
      tile("평균 보유 기간", metrics.average_days === null ? "-" : `${Math.round(metrics.average_days)}거래일`, `전체 기간의 ${percent(metrics.exposure)} 동안 보유`),
    ),
    equityChart(study, benchmark),
    foldTable(study.folds),
    tradeTable(study.trades, currency),
  );
}

/** 해마다 어떤 설정을 골랐고 결과가 어땠는지. 한두 해의 성과에 기댄 전략인지 알 수 있다. */
function foldTable(folds) {
  return el(
    "div",
    {},
    el("h3", {}, "해마다의 결과"),
    el("div", { class: "listing" }, table(
      ["검증한 기간", "전략", "단순 보유", "산 횟수", "고른 설정"],
      folds.map(({ start, end, setting, profit, hold, trades }) => [dateRange(start, end), signed(profit), signed(hold), `${trades}회`, setting]),
    )),
  );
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
