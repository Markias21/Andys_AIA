/**
 * 국내 종목은 네이버의 값을 기본으로 쓰고, 네이버에 없는 것만 야후로 채운다.
 * engine/korean.py 와 같은 계산이다. 이유는 그곳에 적었다. 함께 고친다.
 */

const EXTENDED_HOURS_FROM = "2026-09-14";
const INCOME_KEYS = ["revenue", "operating_income", "net_income"];
const EMPTY_PERIOD = { revenue: null, operating_income: null, net_income: null, liabilities: null, equity: null };
const FREQUENCIES = { annual: "annual", quarterly: "quarter" }; // 화면의 이름 → 네이버의 이름
const INCOME_TITLES = { revenue: "매출액", operating_income: "영업이익", net_income: "지배주주순이익" };
const HUNDRED_MILLION = 1e8;

export const FINANCE_KINDS = Object.values(FREQUENCIES);

export function parseBars(rows) {
  return rows.map((row) => ({
    date: row.localDate.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3"),
    open: row.openPrice,
    high: row.highPrice,
    low: row.lowPrice,
    close: row.closePrice,
    volume: row.accumulatedTradingVolume,
  }));
}

export function mergeBars(yahoo, naver) {
  const byDay = new Map(yahoo.map((bar) => [bar.date, bar]));
  const traded = new Map(naver.filter(({ open, volume }) => open > 0 && volume > 0).map((bar) => [bar.date, bar]));
  const isKnown = (day) => byDay.get(day)?.volume > 0 && traded.has(day);
  let known = yahoo.map(({ date }) => date).find(isKnown);
  if (!known) return yahoo;

  const days = new Set([...byDay.keys(), ...[...traded.keys()].filter((day) => day >= yahoo[0].date)]);
  return [...days].sort().flatMap((day) => {
    const [ours, theirs] = [byDay.get(day), traded.get(day)];
    if (isKnown(day)) known = day;
    if (!theirs || (isKnown(day) && day >= EXTENDED_HOURS_FROM)) return [ours];
    if (day >= EXTENDED_HOURS_FROM) return []; // 거래가 있었지만 정규장 종가를 알 수 없는 날
    const [base, reference] = [byDay.get(known), traded.get(known)];
    const scale = base.open / reference.open;
    const close = theirs.close * scale;
    const { adjusted, close: before } = ours ?? base;
    return [
      {
        date: day,
        open: theirs.open * scale,
        high: theirs.high * scale,
        low: theirs.low * scale,
        close,
        adjusted: (close * adjusted) / before,
        volume: isKnown(day) ? ours.volume : Math.round((theirs.volume * base.volume) / reference.volume),
      },
    ];
  });
}

/** payloads: 네이버의 이름(annual, quarter)별 응답 */
export function parseFinancials(payloads) {
  return Object.fromEntries(Object.entries(FREQUENCIES).map(([kind, name]) => [kind, parsePeriods(payloads[name])]));
}

/** 증권사의 추정치(isConsensus)는 뺀다. ETF 처럼 재무제표가 없으면 빈 배열이다. */
function parsePeriods({ financeInfo }) {
  const rows = Object.fromEntries((financeInfo?.rowList ?? []).map(({ title, columns }) => [title, columns]));
  const amount = (title, key) => {
    const value = Number.parseFloat((rows[title]?.[key]?.value ?? "").replaceAll(",", ""));
    return Number.isFinite(value) ? value * HUNDRED_MILLION : null;
  };
  return (financeInfo?.trTitleList ?? [])
    .filter(({ isConsensus }) => isConsensus === "N")
    .map(({ key }) => ({
      period: `${key.slice(0, 4)}-${key.slice(4, 6)}`,
      ...Object.fromEntries(Object.entries(INCOME_TITLES).map(([name, title]) => [name, amount(title, key)])),
    }));
}

export function mergeFinancials(yahoo, naver) {
  if (![null, "KRW"].includes(yahoo.currency) || !Object.values(naver).some((periods) => periods.length)) return yahoo;
  const merged = Object.keys(FREQUENCIES).map((kind) => [kind, mergePeriods(yahoo[kind], naver[kind])]);
  return { currency: "KRW", ...Object.fromEntries(merged) };
}

function mergePeriods(yahoo, naver) {
  const periods = new Map(yahoo.map((row) => [row.period, row]));
  for (const row of naver) {
    const known = INCOME_KEYS.filter((key) => row[key] !== null).map((key) => [key, row[key]]);
    if (!known.length) continue;
    periods.set(row.period, { period: row.period, ...EMPTY_PERIOD, ...periods.get(row.period), ...Object.fromEntries(known) });
  }
  return [...periods.values()].sort((left, right) => (left.period < right.period ? -1 : 1));
}
