/**
 * 화면이 쓰는 데이터.
 *
 * PC 에서는 로컬 서버(engine/server.py)가 모두 답한다. 휴대폰에서는 GitHub Actions 가 미리 모아 둔 결과
 * (aia_snapshots)를 먼저 찾고, 없는 종목은 aia-stock 함수로 바로 조회한다.
 */

import { isLocal } from "./config.js";
import { ApiError } from "./errors.js";
import { buildPortfolio, ratesOf, usSymbol, WON } from "./portfolio.js";
import { callFunction, insert, remove, select } from "./supabase.js";

// 금요일 마감 뒤에 모은 결과는 월요일 마감까지 새 값이 없다. 이보다 오래되면 수집이 멈춘 것이다.
const FRESH_MS = 76 * 60 * 60 * 1000;

export const search = (query) => (isLocal ? local("search", { q: query }) : callFunction("aia-stock", { view: "search", q: query }));
export const loadChart = (symbol) => loadStock("chart", symbol);
export const loadProfile = (symbol) => loadStock("profile", symbol);
export const loadFinancials = (symbol) => loadStock("financials", symbol);

/** @returns {Promise<{indicators: object[], collectedAt?: Date, isLate?: boolean}>} */
export async function loadMarket() {
  if (isLocal) return { indicators: await local("market") };
  const { payload, ...collected } = await requireSnapshot("market", "all", "아직 모아 둔 시장 지표가 없습니다.");
  return { indicators: payload, ...collected };
}

// 목록과 기사는 화면을 오갈 때마다 다시 받지 않는다.
const KEPT_MS = 60 * 60 * 1000;
const kept = new Map();

/** 한 시장("kr", "us")의 종목 목록. */
export const loadStocks = (market) => keep(`stocks-${market}`, () => loadList("stocks", market));

/** 한 시장에서 최근에 나온 목표주가가 있는 종목 목록. */
export const loadOutlook = (market) => keep(`targets-${market}`, () => (isLocal ? local("outlook", { market }) : loadList("targets", market)));

const isKorean = (symbol) => symbol.includes("."); // 미국 종목의 코드에는 점 대신 - 를 쓴다

/** 한 종목의 증권사별 목표주가. 휴대폰에서는 시장 전체를 모아 둔 것에서 찾고, 없으면 null 이다. */
export async function loadAnalysts(symbol) {
  if (isLocal) return local("analysts", { symbol });
  const market = isKorean(symbol) ? "kr" : "us";
  const { stocks, currency, is_partial } = await keep(`opinions-${market}`, () => loadList("opinions", market));
  return stocks[symbol] ? { currency, is_partial, ...stocks[symbol] } : null;
}

export const loadNews = (symbol) => keep(`news-${symbol}`, () => loadLive("news", symbol));

const loadLive = (view, symbol) => (isLocal ? local(view, { symbol }) : callFunction("aia-stock", { view, symbol }));

function keep(key, load) {
  const saved = kept.get(key);
  if (saved && Date.now() - saved.at < KEPT_MS) return saved.value;
  const value = load();
  kept.set(key, { value, at: Date.now() });
  value.catch(() => kept.delete(key));
  return value;
}

async function loadList(kind, market) {
  if (isLocal) return local(kind, { market });
  const { payload, ...collected } = await requireSnapshot("market", `${kind}-${market}`, "아직 모아 둔 목록이 없습니다.");
  return { ...payload, ...collected };
}

export async function loadMarketSeries(key) {
  if (isLocal) return local("market/series", { key });
  return (await requireSnapshot("series", key, "모아 둔 값이 없는 지표입니다.")).payload;
}

/** 금 괴리율의 지금 수준과 역대 기록. */
export async function loadGold() {
  if (isLocal) return local("market/gold");
  const { payload, ...collected } = await requireSnapshot("market", "gold", "아직 모아 둔 금 괴리율이 없습니다.");
  return { ...payload, ...collected };
}

/** 휴대폰에서는 미리 계산한 결과만 볼 수 있어 rules 를 쓰지 않는다. */
export async function loadBacktest(symbol, rules) {
  if (isLocal) return local("backtest", { symbol, ...rules });
  const { payload, ...collected } = await requireSnapshot(
    "backtest",
    symbol,
    "휴대폰에서는 즐겨찾기한 종목의 백테스트를 볼 수 있습니다. 즐겨찾기에 추가하면 다음 자동 수집 때 계산되며, 몇 시간 걸릴 수 있습니다.",
  );
  if (payload.error) throw new ApiError(payload.error);
  return { ...payload, ...collected };
}

/* ── 즐겨찾기 ───────────────────────────────────────────────── */

export const addFavorite = (symbol, name) => insert("aia_favorites", { symbol, name });
export const removeFavorite = (symbol) => remove("aia_favorites", { symbol: `eq.${symbol}` });
export const isFavorite = async (symbol) => (await select("aia_favorites", { select: "symbol", symbol: `eq.${symbol}` })).length > 0;

/** 즐겨찾기한 종목과 마지막으로 모은 종가. 아직 모으지 않았으면 quote 가 없다. */
export async function loadFavorites() {
  const [favorites, quotes] = await Promise.all([
    select("aia_favorites", { select: "symbol,name", order: "created_at" }),
    select("aia_snapshots", { select: "key,payload", kind: "eq.quote" }),
  ]);
  const found = new Map(quotes.map(({ key, payload }) => [key, payload]));
  return favorites.map((favorite) => ({ ...favorite, quote: found.get(favorite.symbol) }));
}

/* ── 포트폴리오 ─────────────────────────────────────────────── */

/**
 * PIA 의 액티브 투자에 등록한 계좌의 잔고. 읽기만 한다. 본인의 행만 오도록 PIA 의 정책(RLS)이 지킨다.
 * 잔고는 이 브라우저에서만 쓰고, PC 의 프로그램이나 수집 작업에는 보내지 않는다.
 */
export async function loadPortfolio() {
  const investments = await select("pia_investments", { select: "id", kind: "eq.active" });
  const accounts = investments.length
    ? await select("pia_accounts", { select: "id,name,account_tail,synced_at,sync_error", investment_id: anyOf(investments) })
    : [];
  // NUMERIC 을 JSON 숫자로 받으면 부동소수점을 거치므로 문자열로 바꿔 받는다.
  const holdings = accounts.length
    ? await select("pia_holdings", {
        select: "account_id,kind,name,symbol,currency,quantity::text,price::text,price_updated_at,average_cost::text",
        account_id: anyOf(accounts),
      })
    : [];
  const currencies = [...new Set([...holdings.map(({ currency }) => currency), "USD"])].filter((currency) => currency !== WON);
  // 환율을 받지 못하면 그 통화의 평가액만 모르는 것으로 둔다.
  const found = await callFunction("pia-quotes", { rates: currencies.join(",") }).catch(() => ({ rates: [] }));
  const rates = ratesOf(found.rates);
  return { portfolio: buildPortfolio({ accounts, holdings }, rates), rates };
}

const anyOf = (rows) => `in.(${rows.map(({ id }) => id).join(",")})`;

const KOREAN_CODE = /^[0-9][0-9A-Z]{5}$/;

/** 보유 종목의 산업, 베타, 종가. 금현물처럼 이 앱이 다루지 않거나 받지 못한 종목은 null 이다. */
export const loadDetail = (stock) =>
  keep(`detail-${stock.currency}-${stock.code || stock.name}`, async () => {
    const symbol = await symbolOf(stock);
    if (!symbol) return null;
    const [profile, { dates, close }] = await Promise.all([loadProfile(symbol), loadChart(symbol)]);
    return { symbol, ...profile, dates, close };
  }).catch(() => null);

async function symbolOf({ code, currency }) {
  if (currency === "USD") return code ? usSymbol(code) : null;
  if (currency !== WON || !KOREAN_CODE.test(code)) return null;
  // PIA 의 코드에는 코스피와 코스닥의 구분이 없다.
  return (await search(code)).find(({ symbol }) => symbol.startsWith(`${code}.`))?.symbol ?? null;
}

/* ── 받는 곳 ────────────────────────────────────────────────── */

async function loadStock(kind, symbol) {
  if (isLocal) return local(kind, { symbol });
  const saved = await snapshot(kind, symbol);
  if (saved && !saved.isLate) return saved.payload;
  try {
    return await callFunction("aia-stock", { view: kind, symbol });
  } catch (failure) {
    if (saved) return { ...saved.payload, is_stale: true };
    throw failure;
  }
}

async function requireSnapshot(kind, key, missing) {
  const saved = await snapshot(kind, key);
  if (!saved) throw new ApiError(missing);
  return saved;
}

async function snapshot(kind, key) {
  const [row] = await select("aia_snapshots", { select: "payload,updated_at", kind: `eq.${kind}`, key: `eq.${key}` });
  if (!row) return null;
  const collectedAt = new Date(row.updated_at);
  return { payload: row.payload, collectedAt, isLate: Date.now() - collectedAt > FRESH_MS };
}

async function local(name, query = {}) {
  let response;
  try {
    response = await fetch(`/api/${name}?${new URLSearchParams(query)}`);
  } catch {
    throw new ApiError("프로그램에 연결할 수 없습니다. PC에서 실행 중인지 확인해 주세요.");
  }
  const body = await response.json();
  if (!response.ok) throw new ApiError(body.error, response.status);
  return body;
}
