/** PIA 의 테이블을 읽는 방법. 화면과 알림 함수(aia-notify)가 함께 쓴다. PIA 가 이름이나 열을 바꾸면 여기를 고친다. */

import { usSymbol, WON } from "./portfolio.js";

const KOREAN_CODE = /^[0-9][0-9A-Z]{5}$/;

export const anyOf = (rows) => `in.(${rows.map(({ id }) => id).join(",")})`;

/** 매매 내역을 최근 것부터. supabase/schema.sql 의 aia_trades 와 같은 열을 준다. */
export const TRADES_QUERY = {
  select: "account_id,currency,symbol,name,flow,date,traded_on,quantity::text,amount::text",
  flow: "in.(buy,sell)",
  quantity: "not.is.null",
  order: "date.desc,number.desc,id.desc",
};

/**
 * 액티브 투자에 등록한 계좌의 행. NUMERIC 을 JSON 숫자로 받으면 부동소수점을 거치므로 문자열로 바꿔 받는다.
 * @param {(table: string, query: object) => Promise<object[]>} select
 * @param {(accounts: object[]) => Promise<object[]>} selectTrades
 * @param {object} owner 서버에서는 RLS 를 거치지 않으므로 사용자를 고르는 조건을 준다
 */
export async function loadActiveRows(select, selectTrades, owner = {}) {
  const investments = await select("pia_investments", { select: "id", kind: "eq.active", ...owner });
  if (!investments.length) return { accounts: [], holdings: [], trades: [] };
  const accounts = await select("pia_accounts", { select: "id,name,account_tail,synced_at,sync_error", investment_id: anyOf(investments), ...owner });
  if (!accounts.length) return { accounts, holdings: [], trades: [] };
  const [holdings, trades] = await Promise.all([
    select("pia_holdings", {
      select: "account_id,kind,name,symbol,currency,quantity::text,price::text,price_updated_at,average_cost::text",
      account_id: anyOf(accounts),
    }),
    selectTrades(accounts),
  ]);
  return { accounts, holdings, trades };
}

const BALANCE_DAYS = 30; // 결제되지 않은 매매를 찾을 만큼만 읽는다
const DAY_MS = 24 * 60 * 60 * 1000;

/** 최근의 날짜별로 확정된 잔고 [[통화, 종목 코드, 수량], …]. */
export async function loadBalances(select, accounts) {
  if (!accounts.length) return [];
  const from = new Date(Date.now() - BALANCE_DAYS * DAY_MS).toISOString().slice(0, 10);
  return select("pia_daily_snapshots", { select: "account_id,date,balance", account_id: anyOf(accounts), date: `gte.${from}`, balance: "not.is.null" });
}

/** PIA 의 종목을 이 앱의 종목 코드로 바꾼다. 금현물처럼 다루지 않는 종목은 null. */
export async function findSymbol({ code, currency }, search) {
  if (currency === "USD") return code ? usSymbol(code) : null;
  if (currency !== WON || !KOREAN_CODE.test(code)) return null;
  // PIA 의 코드에는 코스피와 코스닥의 구분이 없다.
  return (await search(code)).find(({ symbol }) => symbol.startsWith(`${code}.`))?.symbol ?? null;
}
