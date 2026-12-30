/**
 * 보유 종목이 손절 기준이나 최대 보유 기간에 닿거나, 새로 사고판 이유를 적지 않았으면 휴대폰으로 알린다. 주문은 내지 않는다.
 *
 *   GET  (로그인한 사용자)   → { publicKey }  브라우저가 구독할 때 쓰는 공개 키
 *   POST (로그인한 사용자)   → { sent }       내 기기로 시험 알림을 보낸다
 *   POST (x-cron-secret)    → { sent }       PIA 가 동기화한 잔고를 확정된 종가로 확인한다
 *
 * 예약 작업은 schema.sql 이 만든다. 예약 작업에는 로그인 토큰이 없으므로 --no-verify-jwt 로 배포하고,
 * 누가 불렀는지는 여기서 확인한다. 보유 종목은 기록(log)에 남기지 않는다.
 */

import { buildJournal, unexplained } from "../../../public/journal.js";
import { findSymbol, loadActiveRows, loadBalances } from "../../../public/pia.js";
import { buildPortfolio, ratesOf } from "../../../public/portfolio.js";
import { signalOf } from "../../../public/signals.js";
import { remove, rpc, select, update, upsert } from "../aia-collect/database.js";
import { signedInUser } from "../aia-stock/session.js";
import { chart, search, usdRate } from "../aia-stock/sources.js";
import { messageOf, newAlerts, reminderOf } from "./notice.js";
import { buildPush, createSigningKey, isPushEndpoint, publicKeyOf } from "./webpush.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const CONTACT = "https://github.com/Markias21/Andys_AIA"; // 푸시 서비스가 문제를 알릴 때 쓰는 주소
const PUSH_TIMEOUT_MS = 10_000;
const GONE = new Set([404, 410]); // 사용자가 알림을 끄거나 앱을 지워 없어진 구독
const TEST_MESSAGE = { title: "Andys AIA", body: "알림을 켰습니다. 팔 때가 된 종목이 있으면 이렇게 알려 드립니다.", path: "portfolio" };

const REMIND_DAYS = 7; // 이보다 오래된 매매의 이유는 알리지 않는다

type Row = any; // DB 에서 읽은 행

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const [settings] = await select("aia_notify_settings", { select: "*" });
    if (request.headers.has("x-cron-secret")) {
      if (request.headers.get("x-cron-secret") !== settings.cron_secret) return answer(401, { message: "허용되지 않은 요청입니다." });
      return answer(200, { sent: await checkAll(settings.signing_key) });
    }
    const user = await signedInUser(request.headers, Deno.env.get("SUPABASE_URL"));
    if (user === null) return answer(401, { message: "로그인이 필요합니다." });

    const signingKey = settings.signing_key ?? (await prepare());
    if (request.method === "GET") return answer(200, { publicKey: publicKeyOf(signingKey) });
    const devices = await select("aia_push_subscriptions", { select: "*", user_id: `eq.${user.id}` });
    const sent = await push(devices, TEST_MESSAGE, signingKey);
    return sent > 0 ? answer(200, { sent }) : answer(502, { message: "시험 알림을 보내지 못했습니다. 다시 시도해 주세요." });
  } catch (failure) {
    console.error(failure);
    return answer(500, { message: "알림을 처리하지 못했습니다." });
  }
});

/** 처음 한 번만 서명 키를 만들고, 예약 작업이 부를 주소를 적는다. 동시에 불려도 먼저 저장한 키를 쓴다. */
async function prepare() {
  await update("aia_notify_settings", { signing_key: "is.null" }, {
    signing_key: await createSigningKey(),
    function_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/aia-notify`,
  });
  const [settings] = await select("aia_notify_settings", { select: "signing_key" });
  return settings.signing_key;
}

/* ── 보유 종목 확인 ─────────────────────────────────────────── */

async function checkAll(signingKey: object) {
  const devices = await select("aia_push_subscriptions", { select: "*" });
  let sent = 0;
  for (const userId of new Set<string>(devices.map((device: Row) => device.user_id))) {
    sent += await check(userId, devices.filter((device: Row) => device.user_id === userId), signingKey);
  }
  return sent;
}

async function check(userId: string, devices: Row[], signingKey: object) {
  const selectTrades = (accounts: Row[]) => rpc("aia_trades", { p_accounts: `{${accounts.map(({ id }) => id)}}` });
  const [rows, dollar, [saved]] = await Promise.all([
    loadActiveRows(select, selectTrades, { user_id: `eq.${userId}` }),
    usdRate().catch(() => null), // 환율이 없으면 미국 종목만 확인하지 못한 것으로 둔다
    select("aia_alerts", { select: "notified,reminded", user_id: `eq.${userId}` }),
  ]);
  const rates = ratesOf(dollar === null ? [] : [{ currency: "USD", price: String(dollar), unit: "1" }]);
  const portfolio = buildPortfolio(rows, rates);
  const items = await Promise.all((portfolio?.stocks ?? []).map(async (stock: Row) => {
    const detail = await loadBars(stock).catch(() => null);
    return { key: `${stock.currency}|${stock.code || stock.name}`, name: stock.name, symbol: detail?.symbol, signal: signalOf(stock, detail, rates.get(stock.currency)) };
  }));

  const before = saved?.notified ?? {};
  const { alerts, notified } = newAlerts(items, before);
  const sent = alerts.length ? await push(devices, messageOf(alerts, portfolio!.syncedAt), signingKey) : 0;
  const reminder = await remind(userId, rows, saved?.reminded ?? [], devices, signingKey);
  await upsert("aia_alerts", [{
    user_id: userId,
    checked_at: new Date().toISOString(),
    // 한 기기에도 보내지 못했으면 적지 않는다. 다음 확인 때 다시 보낸다.
    notified: alerts.length && !sent ? before : notified,
    unchecked: items.filter(({ signal }) => signal.profit === null).map(({ name }) => name),
    reminded: reminder.reminded,
  }]);
  return sent + reminder.sent;
}

/** 매매마다 한 번만 알린다. */
async function remind(userId: string, rows: Row, before: string[], devices: Row[], signingKey: object) {
  const [balances, notes] = await Promise.all([
    loadBalances(select, rows.accounts),
    select("aia_trade_notes", { select: "stock,traded_on,flow,reasons", user_id: `eq.${userId}` }),
  ]);
  const waiting = unexplained(buildJournal({ ...rows, balances }, notes).episodes, REMIND_DAYS);
  const added = waiting.filter(({ id }: Row) => !before.includes(id));
  const sent = added.length ? await push(devices, reminderOf(added), signingKey) : 0;
  const known = sent ? [...before, ...added.map(({ id }: Row) => id)] : before;
  return { sent, reminded: known.filter((key) => waiting.some(({ id }: Row) => id === key)) };
}

async function loadBars(stock: Row) {
  const symbol = await findSymbol(stock, search);
  return symbol && (await chart(symbol));
}

/* ── 보내기 ─────────────────────────────────────────────────── */

/** @returns 받은 기기 수 */
async function push(devices: Row[], message: object, signingKey: object) {
  const results = await Promise.all(devices.map((device) => pushTo(device, message, signingKey)));
  return results.filter(Boolean).length;
}

async function pushTo(device: Row, message: object, signingKey: object) {
  if (!isPushEndpoint(device.endpoint)) return false;
  try {
    const { url, options } = await buildPush(device, JSON.stringify(message), { signingKey, contact: CONTACT });
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) } as RequestInit);
    if (GONE.has(response.status)) await remove("aia_push_subscriptions", { id: `eq.${device.id}` });
    if (!response.ok) console.error(`푸시 서비스가 거부했습니다. (${response.status}) ${await response.text()}`);
    return response.ok;
  } catch (failure) {
    console.error(failure);
    return false;
  }
}

function answer(status: number, body: unknown) {
  return Response.json(body, { status, headers: CORS });
}
