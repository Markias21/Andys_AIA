import assert from "node:assert/strict";
import test from "node:test";

import { dec } from "../../public/decimal.js";
import { signalOf } from "../../public/signals.js";
import { messageOf, newAlerts } from "../../supabase/functions/aia-notify/notice.js";

const days = (count) => Array.from({ length: count }, (_, index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10));
const stock = { quantity: dec("10"), cost: dec("1000"), startedOn: "2026-01-01" };
const won = dec("1");

test("확정된 종가가 손절 기준에 닿았는지", () => {
  const at = (price) => signalOf(stock, { dates: days(5), close: [100, 100, 100, 100, price] }, won).reasons;
  assert.deepEqual(at(85.1), []);
  assert.deepEqual(at(85), ["stop_loss"]);
  // 매입 금액이 원화이므로 환율이 내린 것도 손실이다.
  assert.deepEqual(signalOf({ ...stock, cost: dec("1400000") }, { dates: days(1), close: [100] }, dec("1100")).reasons, ["stop_loss"]);
});

test("산 날부터 세어 63거래일째에 알린다", () => {
  const at = (count) => signalOf(stock, { dates: days(count), close: Array(count).fill(100) }, won);
  assert.deepEqual(at(62).reasons, []);
  assert.deepEqual([at(63).heldDays, at(63).reasons], [63, ["max_days"]]);
});

test("모르는 값으로는 판단하지 않는다", () => {
  const unknown = { profit: null, heldDays: null, date: null, reasons: [] };
  assert.deepEqual(signalOf(stock, null, won), unknown);
  const bars = { dates: days(1), close: [1] };
  assert.equal(signalOf({ ...stock, cost: null }, bars, won).profit, null);
  assert.equal(signalOf(stock, bars, undefined).profit, null);
  assert.equal(signalOf({ ...stock, startedOn: null }, bars, won).heldDays, null);
});

/* ── 알림 ───────────────────────────────────────────────────── */

const item = (profit, reasons = [], heldDays = 10) => ({ key: "KRW|1", name: "가", symbol: "000001.KS", signal: { profit, heldDays, reasons, date: "2026-12-30" } });

test("같은 이유는 한 번만 알리고, 매입 가격을 회복해야 다시 알린다", () => {
  const first = newAlerts([item(-0.16, ["stop_loss"])], {});
  assert.equal(first.alerts.length, 1);
  assert.deepEqual(first.notified, { "KRW|1": ["stop_loss"] });
  const steps = [[item(-0.17, ["stop_loss"])], [item(-0.1)], [item(null)]];
  for (const items of steps) assert.deepEqual(newAlerts(items, first.notified), { alerts: [], notified: first.notified });
  assert.deepEqual(newAlerts([item(0.01)], first.notified).notified, {});
  assert.deepEqual(newAlerts([], first.notified).notified, {}); // 판 종목
});

test("이미 알린 종목도 다른 이유가 생기면 그 이유만 알린다", () => {
  const { alerts, notified } = newAlerts([item(-0.2, ["stop_loss", "max_days"], 63)], { "KRW|1": ["stop_loss"] });
  assert.deepEqual(alerts[0].reasons, ["max_days"]);
  assert.deepEqual(notified, { "KRW|1": ["stop_loss", "max_days"] });
  assert.deepEqual(newAlerts([item(-0.2, ["stop_loss"], 5)], notified).notified, { "KRW|1": ["stop_loss"] }); // 팔고 다시 샀다
});

test("알림의 문구", () => {
  const now = Date.parse("2026-12-30T08:00:00Z");
  const [alert] = newAlerts([item(-0.162, ["stop_loss"])], {}).alerts;
  assert.deepEqual(messageOf([alert], "2026-12-30T07:00:00Z", now), {
    title: "가: 손절 기준에 닿았습니다",
    body: "가: -16.2% (2026-12-30 종가)",
    path: "stock/000001.KS/trade",
  });
  const many = messageOf(Array(7).fill(alert), "2026-12-28T07:00:00Z", now);
  assert.match(many.title, /7개/);
  assert.match(many.body, /외 2개\n12월 28일의 잔고로/);
  assert.equal(many.path, "portfolio");
});
