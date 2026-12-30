/** 포트폴리오: PIA 의 액티브 투자에 있는 잔고의 비중과 위험. 종목 화면의 거래 미리보기도 여기에 있다. */

import { loadBacktest, loadDetail, loadPortfolio } from "../api.js";
import { compare, dec, ZERO } from "../decimal.js";
import { card, choices, el, messageOf, pending, table, termLabel, tile } from "../dom.js";
import { change, count, direction, number, percent, won } from "../format.js";
import { industryName } from "../industries.js";
import { isSameStock, profitOf, riskOf, roomFor, shareOfTotal, trade, weightsBy } from "../portfolio.js";
import { REASONS, signalOf } from "../signals.js";
import { savedRules } from "../storage.js";
import { isSignedIn } from "../supabase.js";
import { alertCard } from "./alerts.js";

const PIA_URL = "https://markias21.github.io/Andys_PIA/";
const UNKNOWN = "분류 모름";
const QUANTITY = /^\d+(\.\d+)?$/;

const piaLink = (text) => el("a", { class: "link", href: PIA_URL, target: "_blank", rel: "noopener" }, text);

export function portfolioView() {
  if (!isSignedIn()) return card("포트폴리오", signInNote());
  return el("div", { class: "stack" }, pending(loadPortfolio(), ({ portfolio, rates }) => sections(portfolio, rates), "잔고를 불러오는 중입니다."));
}

const signInNote = () => el("p", { class: "note" }, el("a", { class: "link", href: "#/login" }, "로그인"), "하면 PIA가 동기화한 잔고를 볼 수 있습니다.");
const emptyNote = () => el("p", { class: "note" }, "등록한 계좌가 없습니다. ", piaLink("PIA"), "에서 액티브 투자를 만들고 계좌를 등록하면 여기에 나옵니다.");

function sections(portfolio, rates) {
  if (!portfolio) return card("포트폴리오", emptyNote());
  const details = loadDetails(portfolio);
  const waiting = "종목별 자료를 모으는 중입니다.";
  const signals = details.then((detailOf) => new Map(portfolio.stocks.map((stock) => [stock, signalOf(stock, detailOf(stock), rates.get(stock.currency))])));
  return el(
    "div",
    { class: "stack" },
    card(
      "액티브 투자",
      ...warnings(portfolio),
      el(
        "div",
        { class: "tiles tiles--pair" },
        tile("전체 자산", won(portfolio.total)),
        tile("현금", percent(shareOfTotal(portfolio.cash, portfolio.total)), won(portfolio.cash)),
      ),
      pending(details, (detailOf) => riskTiles(riskOf(portfolio, detailOf)), waiting),
      el("p", { class: "note" }, piaLink("PIA"), `가 동기화한 잔고입니다. ${timesOf(portfolio)}`),
    ),
    portfolio.stocks.length > 0 && card(termLabel("팔 때 확인"), pending(Promise.all([details, signals]), ([detailOf, found]) => signalList(portfolio, detailOf, found), waiting)),
    card("보유 종목", pending(Promise.all([details, signals]), ([detailOf, found]) => holdingTable(portfolio, detailOf, found), waiting)),
    portfolio.total && portfolio.stocks.length > 0 && card("산업 비중", pending(details, (detailOf) => industryWeights(portfolio, detailOf), waiting)),
    alertCard(),
  );
}

/** 종목을 주면 그 종목의 자료를 주는 함수. */
async function loadDetails({ stocks }) {
  const details = new Map(await Promise.all(stocks.map(async (stock) => [stock, await loadDetail(stock)])));
  return (stock) => details.get(stock) ?? null;
}

function warnings({ unread, missingCurrencies, failed }) {
  const warning = (text) => el("p", { class: "warning" }, text);
  return [
    unread.length > 0 && warning(`아직 잔고를 읽지 못한 계좌가 있어 합계를 계산하지 않았습니다: ${unread.join(", ")}`),
    missingCurrencies.length > 0 && warning(`환율을 받지 못해 합계를 계산하지 않았습니다: ${missingCurrencies.join(", ")}`),
    failed.length > 0 && warning(`마지막 동기화가 실패해 이전 잔고를 보여줍니다: ${failed.join(", ")}`),
  ].filter(Boolean);
}

function timesOf({ syncedAt, pricedAt }) {
  const text = (at) => new Date(at).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  return [syncedAt && `잔고 ${text(syncedAt)}`, pricedAt && `시세 ${text(pricedAt)}`].filter(Boolean).join(", ") + (syncedAt || pricedAt ? " 기준" : "");
}

function riskTiles({ beta, volatility, unknown }) {
  return [
    el(
      "div",
      { class: "tiles tiles--pair" },
      tile(termLabel("베타", "포트폴리오 베타"), number(beta), "현금 포함, 각 시장 지수 대비"),
      tile(termLabel("변동성"), percent(volatility), "현금 포함, 최근 1년"),
    ),
    unknownNote(unknown),
  ].filter(Boolean);
}

const unknownNote = (names) =>
  names.length > 0 && el("p", { class: "note" }, `자료가 없거나 상장한 지 1년이 안 된 종목이 있어 계산하지 못한 값이 있습니다: ${names.join(", ")}`);

/** 손절 기준이나 최대 보유 기간에 닿은 종목. 알림과 같은 기준으로 판단한다. */
function signalList({ stocks }, detailOf, signals) {
  const reached = stocks.filter((stock) => signals.get(stock).reasons.length);
  const names = (isUnknown) => stocks.filter((stock) => isUnknown(signals.get(stock))).map(({ name }) => name).join(", ");
  const [unpriced, undated] = [names(({ profit }) => profit === null), names(({ heldDays }) => heldDays === null)];
  return [
    ...reached.map((stock) => {
      const { reasons, profit, heldDays } = signals.get(stock);
      const facts = [profit !== null && change(profit), heldDays !== null && `${heldDays}거래일째`].filter(Boolean).join(", ");
      return el("a", { class: "warning", href: `#/stock/${detailOf(stock).symbol}/trade` }, `${stock.name}: ${reasons.map((reason) => REASONS[reason]).join(". ")} (${facts})`);
    }),
    !reached.length && el("p", { class: "note" }, "손절 기준이나 최대 보유 기간에 닿은 종목이 없습니다."),
    unpriced && el("p", { class: "note" }, `종가나 매입 금액을 몰라 손절 기준을 확인하지 못한 종목: ${unpriced}`),
    undated && el("p", { class: "note" }, `매매 내역으로 산 날을 알 수 없어 보유 기간을 확인하지 못한 종목: ${undated}`),
  ].filter(Boolean);
}

function holdingTable(portfolio, detailOf, signals) {
  const { stocks, cash, total } = portfolio;
  const rows = stocks.map((stock) => {
    const detail = detailOf(stock);
    const profit = change(profitOf(stock));
    const { heldDays } = signals.get(stock);
    const about = [detail && groupOf(detail, "industry"), heldDays && `${heldDays}거래일째`].filter(Boolean).join(" · ");
    return [
      detail ? el("a", { class: "stock-link", href: `#/stock/${detail.symbol}` }, stock.name, el("small", {}, about)) : stock.name,
      percent(shareOfTotal(stock.value, total)),
      el("span", { class: direction(profit) }, profit),
      won(stock.value),
      number(detail?.beta ?? null),
    ];
  });
  rows.push(["현금", percent(shareOfTotal(cash, total)), "-", won(cash), "-"]);
  return [
    el("div", { class: "listing" }, table(["종목", "비중", "수익률", "평가액", termLabel("베타")], rows)),
    el("p", { class: "note" }, "수익률은 원화로 계산하므로 미국 종목에는 환율 변동이 들어 있습니다."),
  ];
}

/* ── 산업 비중 ──────────────────────────────────────────────── */

const groupOf = (detail, by) => (detail?.is_etf ? "ETF" : detail?.[by] ? industryName(detail[by]) : UNKNOWN);

function industryWeights(portfolio, detailOf) {
  const slot = el("div", { class: "weights" });
  const show = (by) =>
    slot.replaceChildren(
      ...[...weightsBy(portfolio, (stock) => groupOf(detailOf(stock), by)), ["현금", shareOfTotal(portfolio.cash, portfolio.total)]].map(([name, weight]) =>
        el("div", {}, el("span", {}, name), el("progress", { value: weight, max: 1, "aria-label": name }), el("span", {}, percent(weight))),
      ),
    );
  show("sector");
  return [choices("묶는 기준", [["sector", "섹터"], ["industry", "산업"]], "sector", show), slot];
}

/* ── 거래 미리보기 ──────────────────────────────────────────── */

export function tradeView(symbol, chart, profile) {
  if (!isSignedIn()) return card("거래 미리보기", signInNote());
  const loading = Promise.all([loadPortfolio(), chart, profile]).then(async ([{ portfolio, rates }, prices, info]) => {
    const details = portfolio && (await loadDetails(portfolio));
    return tradeForm({ symbol, portfolio, rates, prices, info, details });
  });
  return card("거래 미리보기", pending(loading, (content) => content, "잔고와 종목별 자료를 모으는 중입니다."));
}

function tradeForm({ symbol, portfolio, rates, prices, info, details }) {
  if (!portfolio) return emptyNote();
  const rate = rates.get(prices.currency);
  if (!portfolio.total || !rate) return warnings({ ...portfolio, missingCurrencies: rate ? portfolio.missingCurrencies : [prices.currency] });

  const target = portfolio.stocks.find((stock) => isSameStock(stock, symbol)) ?? {
    name: info.name,
    code: symbol,
    currency: prices.currency,
    price: dec(prices.close.at(-1)),
    quantity: ZERO,
    cost: null,
  };
  const detail = { ...info, dates: prices.dates, close: prices.close };
  const detailOf = (stock) => (stock.code === target.code && stock.currency === target.currency ? detail : details(stock));
  const now = summary(portfolio, target, detailOf);

  let side = "buy";
  const result = el("div", { class: "stack", role: "status" });
  const input = el("input", { inputmode: "decimal", placeholder: "0", autocomplete: "off", oninput: draw });
  function draw() {
    const text = input.value.replaceAll(",", "").trim();
    if (!text) return result.replaceChildren(compareTable(now));
    if (!QUANTITY.test(text)) return result.replaceChildren(el("p", { class: "error" }, "수량을 숫자로 입력해 주세요."));
    const { value, error, portfolio: after } = trade(portfolio, target, side, dec(text), rate);
    result.replaceChildren(
      ...[el("p", { class: "lead" }, `약 ${won(value)}어치입니다.`), error && el("p", { class: "error" }, error), compareTable(now, after && summary(after, target, detailOf))].filter(Boolean),
    );
  }
  draw();

  return [
    el(
      "div",
      { class: "rules" },
      choices("거래", [["buy", "매수"], ["sell", "매도"]], side, (value) => {
        side = value;
        draw();
      }),
      el("label", { class: "field" }, "수량", el("span", {}, input, "주")),
    ),
    limitNote(symbol, portfolio, target, rate, (shares) => {
      input.value = shares;
      draw();
    }),
    result,
    el("p", { class: "note" }, "수수료와 세금은 빼지 않은 값이고, 이미 가진 종목은 PIA의 시세로, 새 종목은 마지막 종가로 계산합니다. 여기에서 주문이 나가지는 않습니다."),
  ];
}

function summary(portfolio, target, detailOf) {
  const weightOf = (isIncluded) => portfolio.stocks.filter(isIncluded).reduce((all, { value }) => all + shareOfTotal(value, portfolio.total), 0);
  const sector = groupOf(detailOf(target), "sector");
  return {
    stock: weightOf(({ code, currency }) => code === target.code && currency === target.currency),
    sector,
    sectorWeight: weightOf((stock) => groupOf(detailOf(stock), "sector") === sector),
    cash: shareOfTotal(portfolio.cash, portfolio.total),
    ...riskOf(portfolio, detailOf),
  };
}

function compareTable(now, after) {
  const row = (name, format, key) => [name, format(now[key]), after ? format(after[key]) : "-"];
  return el(
    "div",
    {},
    table(
      ["전체에서", "지금", "거래 후"],
      [
        row("이 종목의 비중", percent, "stock"),
        row(`${now.sector} 비중`, percent, "sectorWeight"),
        row("현금 비중", percent, "cash"),
        row(termLabel("베타", "포트폴리오 베타"), number, "beta"),
        row(termLabel("변동성"), percent, "volatility"),
      ],
    ),
    unknownNote([...new Set([...now.unknown, ...(after?.unknown ?? [])])]),
  );
}

/** 손실 한도에 맞춘 최대 비중. 백테스트가 있어야 알 수 있다. */
function limitNote(symbol, portfolio, target, rate, onPick) {
  const slot = el("p", { class: "note" }, "손실 한도에 맞춘 최대 비중을 계산하는 중입니다.");
  loadBacktest(symbol, savedRules())
    .then(({ position }) => {
      if (!position) return slot.replaceChildren("과거 자료가 짧아 손실 한도에 맞춘 최대 비중은 계산하지 못했습니다.");
      const room = roomFor(portfolio, target, position.weight_percent, rate);
      const shares = count(room.toNumber());
      slot.replaceChildren(
        ...[
          termLabel("손실 한도에 맞춘 최대 비중", "투자 금액"),
          `은 ${position.weight_percent}%입니다. `,
          compare(room, ZERO) > 0 ? el("button", { class: "plain link", type: "button", onclick: () => onPick(shares) }, `${shares}주까지 더 살 수 있습니다`) : "더 살 수 있는 수량이 없습니다.",
        ],
      );
    })
    .catch((failure) => slot.replaceChildren(`손실 한도에 맞춘 최대 비중을 알 수 없습니다. ${messageOf(failure)}`));
  return slot;
}
