/**
 * 매매 기록. 계좌의 매매 내역과 잔고로 '처음 산 날부터 모두 판 날까지'를 한 거래로 묶고, 직접 적은 이유를 잇는다.
 *
 * 증권사의 내역은 결제된 뒤에 들어온다. 그전에는 잔고의 변화로 매매를 알아내 '결제 전'으로 기록하고,
 * 내역이 들어오면 그 값으로 바뀐다. 화면과 알림 함수(aia-notify)가 함께 쓴다. 수량과 금액은 십진수로, 수익률은 부동소수점으로 계산한다.
 */

import { add, compare, dec, multiply, subtract, sum, ZERO } from "./decimal.js";
import { usSymbol } from "./portfolio.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const PENDING_DAYS = 10; // 이보다 오래된 잔고의 변화는 매매가 아니라 입고나 액면분할로 본다
const NOTE_SHIFT_DAYS = 7; // 결제 전에 적은 이유의 날짜는 실제 체결일과 며칠 다를 수 있다
const INDEX_GAP_DAYS = 10; // 지수의 값이 이보다 오래 비어 있으면 모르는 것으로 둔다
export const FEW_TRADES = 10; // 끝난 거래가 이보다 적으면 평균을 믿기 어렵다

/** 이유의 종류. 저장하는 값이므로 이름을 바꾸지 않는다. */
export const REASONS = {
  buy: { industry: "산업 전망", earnings: "실적", value: "저평가·목표주가", news: "기사·뉴스", chart: "차트 신호", other: "기타" },
  sell: { stop: "손절", target: "목표 도달", period: "보유 기간", view: "판단이 바뀜", switch: "종목 교체", cash: "현금 필요", other: "기타" },
};

export const koreanDay = (at) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

const stockKey = (currency, code, name) => `${currency}|${usSymbol(code) || name}`;
const signed = (flow, quantity) => (flow === "buy" ? dec(quantity) : subtract(ZERO, quantity));
const isZero = (value) => compare(value, ZERO) === 0;

/* ── 거래로 묶기 ────────────────────────────────────────────── */

/**
 * @param {{accounts: object[], holdings: object[], trades: object[], balances: {account_id: number, date: string, balance: [string, string, string][]}[]}} rows
 *   PIA 의 행. balances 는 날짜별로 확정된 잔고이다
 * @param {object[]} notes aia_trade_notes 의 행
 * @returns {{episodes: object[], orphans: object[]}} 최근 것부터. orphans 는 이을 매매를 찾지 못한 기록이다
 */
export function buildJournal({ accounts, holdings, trades, balances }, notes, today = koreanDay(Date.now())) {
  // 직접 입력한 계좌에는 매매 내역이 없다.
  const linked = new Set(accounts.filter(({ account_tail: tail }) => tail).map(({ id }) => id));
  const stocks = new Map();
  const stockOf = (currency, code, name) => {
    const key = stockKey(currency, code, name);
    if (!stocks.has(key)) stocks.set(key, { key, code, name, currency, held: ZERO, price: null, pricedAt: null, entries: new Map() });
    return stocks.get(key);
  };
  const owned = holdings.filter(({ kind, account_id: id }) => kind !== "cash" && linked.has(id));
  for (const { currency, symbol, name, quantity, price, price_updated_at: pricedAt } of owned) {
    const stock = stockOf(currency, symbol, name);
    Object.assign(stock, { held: add(stock.held, quantity), price: dec(price), pricedAt });
  }
  const settled = trades.filter(({ account_id: id }) => linked.has(id)).map((row) => ({ ...row, day: row.traded_on ?? row.date }));
  for (const { currency, symbol, name, day, flow, quantity, amount } of settled) {
    addEntry(stockOf(currency, symbol, name), { day, flow, quantity: dec(quantity), amount: isZero(amount) ? null : dec(amount), isPending: false });
  }
  for (const account of accounts.filter(({ id }) => linked.has(id))) {
    const own = (row) => row.account_id === account.id;
    for (const { stock, ...entry } of pendingTrades(account, owned.filter(own), settled.filter(own), balances.filter(own), today)) {
      addEntry(stocks.get(stock), { ...entry, amount: null, isPending: true });
    }
  }

  const episodes = [...stocks.values()].flatMap(episodesOf);
  const orphans = attachNotes(episodes.flatMap(({ trades: all }) => all), notes);
  const lastDay = ({ trades: all }) => all.at(-1).day;
  return { episodes: episodes.sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || lastDay(b).localeCompare(lastDay(a))), orphans };
}

/** 같은 날 나누어 체결된 것은 한 번의 매매로 합친다. */
function addEntry({ key, currency, entries }, entry) {
  const id = `${key}|${entry.day}|${entry.flow}`;
  const same = entries.get(id);
  entries.set(id, same
    ? {
        ...same,
        quantity: add(same.quantity, entry.quantity),
        amount: same.amount && entry.amount && add(same.amount, entry.amount),
        isPending: same.isPending || entry.isPending,
      }
    : { ...entry, id, stock: key, currency, note: null });
}

/**
 * 잔고는 변했지만 아직 내역에 없는 매매. 날짜별 잔고의 차이에서 내역으로 설명되는 만큼을 뺀다.
 * @returns {{stock: string, day: string, flow: "buy" | "sell", quantity: import("./decimal.js").Dec}[]}
 */
function pendingTrades({ synced_at: syncedAt }, holdings, trades, balances, today) {
  if (!syncedAt) return [];
  const last = koreanDay(syncedAt);
  const points = balances
    .filter(({ date }) => date < last)
    .map(({ date, balance }) => ({ day: date, quantities: quantitiesOf(balance.filter(([, code]) => code !== "")) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  if (!points.length) return [];
  points.push({ day: last, quantities: quantitiesOf(holdings.map(({ currency, symbol, quantity }) => [currency, symbol, quantity])) });

  const names = holdings.filter(({ symbol }) => symbol !== "").map(({ currency, symbol }) => stockKey(currency, symbol, ""));
  return [...new Set(names)].flatMap((stock) => {
    const own = trades.filter(({ currency, symbol, name }) => stockKey(currency, symbol, name) === stock);
    const found = [];
    let expected = ZERO; // 내역에는 있지만 아직 잔고의 변화로 보이지 않은 수량
    for (const [index, { day, quantities }] of points.entries()) {
      if (index === 0) continue;
      const before = points[index - 1];
      const change = subtract(quantities.get(stock) ?? ZERO, before.quantities.get(stock) ?? ZERO);
      expected = sum([expected, ...own.filter((trade) => trade.day > before.day && trade.day <= day).map(({ flow, quantity }) => signed(flow, quantity))]);
      if (isZero(change)) continue;
      const rest = subtract(change, expected);
      expected = ZERO;
      if (!isZero(rest)) found.push({ day, change: rest });
    }
    // 날짜가 어긋나 서로 지워지는 것이 있으면 합계만 남긴다.
    const changes = isZero(expected) || !found.length ? found : [{ day: found.at(-1).day, change: subtract(sum(found.map(({ change }) => change)), expected) }];
    return changes
      .filter(({ day, change }) => !isZero(change) && daysBetween(day, today) <= PENDING_DAYS)
      .map(({ day, change }) => {
        const isBuy = compare(change, ZERO) > 0;
        return { stock, day, flow: isBuy ? "buy" : "sell", quantity: isBuy ? change : subtract(ZERO, change) };
      });
  });
}

const quantitiesOf = (balance) => new Map(balance.map(([currency, code, quantity]) => [stockKey(currency, code, ""), dec(quantity)]));

/** 수량이 0이 될 때마다 거래를 끝낸다. 하루 안의 순서는 알 수 없으므로 산 것을 먼저 센다. */
function episodesOf({ entries, held, ...stock }) {
  const trades = [...entries.values()].sort((a, b) => a.day.localeCompare(b.day) || a.flow.localeCompare(b.flow));
  // 0이 아니면 내역이 시작되기 전부터 가지고 있었거나, 입고나 액면분할처럼 매매가 아닌 변화가 있었다.
  const opening = subtract(held, sum(trades.map(({ flow, quantity }) => signed(flow, quantity))));
  const isShort = compare(opening, ZERO) < 0;
  let left = isShort ? ZERO : opening;
  let isPartial = !isZero(opening);
  const episodes = [];
  let current = [];
  const close = (isOpen) => {
    episodes.push({ ...stock, id: current[0].id, trades: current, isOpen, isPartial, left: isOpen ? held : ZERO, startedOn: isPartial ? null : current[0].day, endedOn: isOpen ? null : current.at(-1).day });
    current = [];
    isPartial = isShort;
  };
  for (const trade of trades) {
    current.push({ ...trade, before: left });
    left = add(left, signed(trade.flow, trade.quantity));
    if (compare(left, ZERO) < 0) [left, isPartial] = [ZERO, true];
    if (isZero(left)) close(false);
  }
  if (current.length) close(!isZero(held));
  return episodes;
}

/** 날짜가 같은 매매에 먼저 잇고, 남은 것은 며칠 안의 같은 매매에 잇는다. */
function attachNotes(trades, notes) {
  const byId = new Map(trades.map((trade) => [trade.id, trade]));
  const rest = notes.filter((note) => {
    const trade = byId.get(`${note.stock}|${note.traded_on}|${note.flow}`);
    if (trade) trade.note = note;
    return !trade;
  });
  return rest.filter((note) => {
    const distance = ({ day }) => Math.abs(daysBetween(day, note.traded_on));
    const [nearest] = trades
      .filter((trade) => !trade.note && trade.stock === note.stock && trade.flow === note.flow && distance(trade) <= NOTE_SHIFT_DAYS)
      .sort((a, b) => distance(a) - distance(b));
    if (nearest) nearest.note = note;
    return !nearest;
  });
}

/* ── 결과 ───────────────────────────────────────────────────── */

/**
 * 종목의 통화로 계산한 수익률과, 같은 날 같은 금액으로 지수를 사고팔았을 때의 수익률.
 * @param {{dates: string[], values: (number | null)[]} | null} index
 * @returns {{profit: number | null, market: number | null}} 금액을 모르는 매매가 있으면 둘 다 null
 */
export function resultOf({ trades, isPartial, isOpen, left, price, pricedAt }, index) {
  const unknown = { profit: null, market: null };
  if (isPartial || trades.some(({ amount }) => amount === null)) return unknown;
  const amountOf = (side) => sum(trades.filter(({ flow }) => flow === side).map(({ amount }) => amount));
  const bought = amountOf("buy").toNumber();
  const profit = add(amountOf("sell"), isOpen ? multiply(left, price) : ZERO).toNumber() / bought - 1;

  let [units, received] = [0, 0];
  for (const { flow, day, quantity, amount, before } of trades) {
    const level = levelAt(index, day);
    if (level === null) return { profit, market: null };
    if (flow === "buy") units += amount.toNumber() / level;
    else {
      const sold = units * (quantity.toNumber() / before.toNumber());
      units -= sold;
      received += sold * level;
    }
  }
  if (!isOpen) return { profit, market: received / bought - 1 };
  const level = pricedAt ? levelAt(index, koreanDay(pricedAt)) : null;
  return { profit, market: level === null ? null : (received + units * level) / bought - 1 };
}

function levelAt(index, day) {
  const found = index ? index.dates.findLastIndex((date, order) => date <= day && index.values[order] !== null) : -1;
  return found < 0 || daysBetween(index.dates[found], day) > INDEX_GAP_DAYS ? null : index.values[found];
}

const mean = (values) => (values.length ? values.reduce((all, value) => all + value, 0) / values.length : null);

/** 끝난 거래의 요약. excess 는 지수보다 더 번 비율의 평균이다. */
export function summarize(results) {
  const known = results.filter(({ profit }) => profit !== null);
  return {
    count: known.length,
    winRate: known.length ? known.filter(({ profit }) => profit > 0).length / known.length : null,
    profit: mean(known.map(({ profit }) => profit)),
    excess: mean(known.filter(({ market }) => market !== null).map(({ profit, market }) => profit - market)),
  };
}

/** 산 이유나 판 이유마다의 요약. 한 거래에 이유가 여럿이면 각각에 넣는다. 많은 것부터 준다. */
export function byReason(items, flow) {
  return Object.entries(REASONS[flow])
    .map(([code, name]) => ({
      name,
      ...summarize(items.filter(({ episode }) => episode.trades.some((trade) => trade.flow === flow && trade.note?.reasons.includes(code))).map(({ result }) => result)),
    }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count);
}

/* ── AI 에게 줄 글 ──────────────────────────────────────────── */

const percentText = (ratio) => (ratio === null ? "모름" : `${(ratio * 100).toFixed(1)}%`);

/** 매매 기록 전체를 글로 옮긴다. 계좌와 금액, 수량은 넣지 않는다. */
export function journalText(items) {
  const blocks = items.map(({ episode, result, indexName }) => {
    const { name, trades, isOpen, isPartial, startedOn, endedOn } = episode;
    return [
      `## ${name} (${isOpen ? "보유 중" : "끝난 거래"})`,
      `- 기간: ${startedOn ?? "모름"} ~ ${endedOn ?? "보유 중"}`,
      `- 수익률: ${percentText(result.profit)}, 같은 때 ${indexName ?? "지수"}: ${percentText(result.market)}`,
      isPartial && "- 매매 내역이 모자라 처음부터의 결과는 알 수 없음",
      ...trades.map(({ day, flow, note }) => {
        const side = flow === "buy" ? "매수" : "매도";
        if (!note) return `- ${day} ${side}: 이유를 적지 않음`;
        const tags = note.reasons.map((code) => REASONS[flow][code]).join(", ");
        const later = note.follow_up && `${flow === "buy" ? "틀렸다고 볼 기준" : "배운 점"}: ${note.follow_up}`;
        return `- ${day} ${side}: ${[tags && `[${tags}]`, note.memo, later].filter(Boolean).join(" / ")}`;
      }),
    ].filter(Boolean).join("\n");
  });
  return [
    "아래는 내 액티브 투자(보유 0~3개월, 최대 6개월)의 매매 기록이다. 다음을 분석해 줘.",
    "1. 어떤 이유로 샀을 때 지수보다 나았고, 어떤 이유로 샀을 때 못했는지",
    "2. 살 때 적은 '틀렸다고 볼 기준'을 지켰는지",
    "3. 되풀이되는 실수와 잘한 점",
    "거래 수가 적으면 우연일 수 있다고 분명히 말하고, 기록에 없는 내용은 추측하지 말아 줘.",
    ...blocks,
  ].join("\n\n");
}

/* ── 알림 ───────────────────────────────────────────────────── */

/** 최근 며칠 안의 매매 중 이유를 적지 않은 것. */
export const unexplained = (episodes, days, today = koreanDay(Date.now())) =>
  episodes.flatMap(({ name, trades }) => trades.filter(({ note, day }) => !note && daysBetween(day, today) <= days).map((trade) => ({ ...trade, name })));
