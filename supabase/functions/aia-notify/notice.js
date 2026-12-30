/** 무엇을 새로 알릴지, 무엇이라고 알릴지 정한다. 저장소나 네트워크에 의존하지 않는다. */

import { REASONS } from "../../../public/signals.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ITEMS = 5; // 알림에 적는 종목 수. 나머지는 앱에서 본다

/**
 * 같은 이유는 한 번만 알린다. 손절은 기준을 오르내리며 되풀이해 알리지 않도록, 매입 가격을 회복한 뒤에만 다시 알린다.
 * @param {{key: string, signal: object}[]} items 보유 종목
 * @param {Record<string, string[]>} notified 종목마다 이미 알린 이유
 * @returns {{alerts: object[], notified: Record<string, string[]>}} notified 는 알린 뒤에 저장할 값. 판 종목은 빠진다
 */
export function newAlerts(items, notified) {
  const alerts = [];
  const next = {};
  for (const item of items) {
    const { profit, heldDays, reasons } = item.signal;
    const before = notified[item.key] ?? [];
    const kept = before.filter((reason) => (reason === "stop_loss" ? profit === null || profit < 0 : heldDays === null || reasons.includes(reason)));
    const added = reasons.filter((reason) => !kept.includes(reason));
    if (added.length) alerts.push({ ...item, reasons: added });
    if (kept.length + added.length) next[item.key] = [...kept, ...added];
  }
  return { alerts, notified: next };
}

export function messageOf(alerts, syncedAt, now = Date.now()) {
  const [first] = alerts;
  const isSingle = alerts.length === 1;
  const lines = alerts.slice(0, MAX_ITEMS).map(({ name, reasons, signal }) => `${name}: ${reasons.map((reason) => describe(reason, signal)).join(", ")}`);
  const rest = alerts.length - lines.length;
  return {
    title: isSingle ? `${first.name}: ${REASONS[first.reasons[0]]}` : `팔지 확인할 종목이 ${alerts.length}개 있습니다`,
    body: [...lines, rest > 0 && `외 ${rest}개`, oldBalance(syncedAt, now)].filter(Boolean).join("\n"),
    path: isSingle ? `stock/${first.symbol}/trade` : "portfolio",
  };
}

const describe = (reason, { profit, heldDays, date }) => (reason === "stop_loss" ? `${(profit * 100).toFixed(1)}% (${date} 종가)` : `${heldDays}거래일째 보유`);

/** 새로 사고판 종목의 이유를 적으라는 알림. */
export function reminderOf(trades) {
  const lines = trades.slice(0, MAX_ITEMS).map(({ name, day, flow }) => `${name}: ${day} ${flow === "buy" ? "매수" : "매도"}`);
  const rest = trades.length - lines.length;
  return { title: "사고판 이유를 적어 주세요", body: [...lines, rest > 0 && `외 ${rest}건`].filter(Boolean).join("\n"), path: "journal" };
}

/** PC 실행기가 하루 넘게 꺼져 있었다면 이미 판 종목일 수 있다. */
function oldBalance(syncedAt, now) {
  if (syncedAt === null || now - Date.parse(syncedAt) <= DAY_MS) return null;
  const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" }).format(Date.parse(syncedAt));
  return `${date}의 잔고로 확인했습니다.`;
}
