import assert from "node:assert/strict";
import test from "node:test";

import { compare } from "../../public/decimal.js";
import { buildJournal, byReason, journalText, resultOf, summarize, unexplained } from "../../public/journal.js";
import { reminderOf } from "../../supabase/functions/aia-notify/notice.js";

const TODAY = "2026-12-30";
const account = (id = 1, more = {}) => ({ id, account_tail: "0000", synced_at: `${TODAY}T03:00:00Z`, ...more });
const hold = (quantity, more = {}) => ({ account_id: 1, kind: "security", name: "가", symbol: "005930", currency: "KRW", quantity, price: "120", price_updated_at: `${TODAY}T03:00:00Z`, ...more });
const deal = (flow, quantity, amount, day, more = {}) => ({ account_id: 1, currency: "KRW", symbol: "005930", name: "가", flow, quantity, amount, date: day, traded_on: null, ...more });
const balance = (date, quantity, more = {}) => ({ account_id: 1, date, balance: [["KRW", "", "5000"], ...(quantity ? [["KRW", "005930", quantity]] : [])], ...more });
const build = (rows, notes = []) => buildJournal({ accounts: [account()], holdings: [], trades: [], balances: [], ...rows }, notes, TODAY);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
const equal = (actual, expected) => assert.equal(compare(actual, expected), 0);
const shape = ({ trades }) => trades.map(({ day, flow, quantity, isPending }) => [day, flow, quantity.toNumber(), isPending]);

/* ── 거래로 묶기 ────────────────────────────────────────────── */

test("처음 산 날부터 모두 판 날까지를 한 거래로 묶는다", () => {
  const trades = [
    deal("buy", "5", "550", "2026-12-20"),
    deal("sell", "10", "1200", "2026-12-10"),
    deal("buy", "4", "400", "2026-12-03", { traded_on: "2026-12-01" }),
    deal("buy", "3", "300", "2026-12-01"),
    deal("buy", "3", "300", "2026-12-01"),
  ];
  const { episodes } = build({ holdings: [hold("5")], trades });
  assert.deepEqual(episodes.map(({ isOpen, isPartial, startedOn, endedOn }) => [isOpen, isPartial, startedOn, endedOn]), [
    [true, false, "2026-12-20", null],
    [false, false, "2026-12-01", "2026-12-10"],
  ]);
  assert.deepEqual(shape(episodes[1]), [["2026-12-01", "buy", 10, false], ["2026-12-10", "sell", 10, false]]);
  equal(episodes[1].trades[0].amount, "1000");
});

test("여러 계좌의 같은 종목을 합치고, 직접 입력한 계좌는 빼고, 미국 종목의 코드를 맞춘다", () => {
  const us = { symbol: "AAPL.O", currency: "USD" };
  const { episodes } = build({
    accounts: [account(), account(2), account(3, { account_tail: null })],
    holdings: [hold("1", us), hold("2", { ...us, account_id: 2 }), hold("9", { ...us, account_id: 3 })],
    trades: [deal("buy", "1", "100", "2026-12-01", { currency: "USD", symbol: "AAPL" }), deal("buy", "2", "200", "2026-12-02", { currency: "USD", symbol: "AAPL", account_id: 2 })],
  });
  assert.equal(episodes.length, 1);
  assert.equal(episodes[0].isPartial, false);
  equal(episodes[0].left, "3");
});

test("내역이 모자라면 처음 거래의 결과를 만들지 않는다", () => {
  const { episodes } = build({ holdings: [hold("2")], trades: [deal("buy", "2", "200", "2026-12-20"), deal("sell", "7", "700", "2026-12-10")] });
  assert.deepEqual(episodes.map(({ isPartial, startedOn }) => [isPartial, startedOn]), [[false, "2026-12-20"], [true, null]]);
  assert.deepEqual(resultOf(episodes[1], null), { profit: null, market: null });
  // 내역으로는 남아야 하는데 잔고에는 없다(출고 등).
  assert.equal(build({ holdings: [hold("0")], trades: [deal("buy", "2", "200", "2026-12-20")] }).episodes[0].isPartial, true);
});

/* ── 결제 전의 매매 ─────────────────────────────────────────── */

test("잔고의 변화로 결제 전의 매매를 알아낸다", () => {
  const bought = build({ holdings: [hold("10")], balances: [balance("2026-12-28"), balance("2026-12-29", "10")] }).episodes;
  assert.deepEqual(shape(bought[0]), [["2026-12-29", "buy", 10, true]]);
  assert.equal(bought[0].isPartial, false);
  assert.deepEqual(resultOf(bought[0], null), { profit: null, market: null });

  const sold = build({ holdings: [hold("0")], trades: [deal("buy", "10", "1000", "2026-12-01")], balances: [balance("2026-12-29", "10")] }).episodes;
  assert.deepEqual(shape(sold[0]), [["2026-12-01", "buy", 10, false], [TODAY, "sell", 10, true]]);
  assert.equal(sold[0].isOpen, false);
});

test("내역이 들어온 매매는 두 번 적지 않는다", () => {
  const balances = [balance("2026-12-24"), balance("2026-12-28", "10")];
  const rows = (day) => ({ holdings: [hold("10")], trades: [deal("buy", "10", "1000", TODAY, { traded_on: day })], balances });
  // 체결일이 잔고가 변한 날보다 이르거나 늦어도 같은 매매다.
  for (const day of ["2026-12-28", "2026-12-25", "2026-12-29"]) assert.deepEqual(shape(build(rows(day)).episodes[0]), [[day, "buy", 10, false]]);
  // 일부만 결제되었으면 나머지가 결제 전이다.
  const part = build({ holdings: [hold("10")], trades: [deal("buy", "4", "400", "2026-12-28")], balances }).episodes[0];
  assert.deepEqual(shape(part), [["2026-12-28", "buy", 10, true]]);
  assert.equal(part.trades[0].amount, null);
});

test("오래된 잔고의 변화와 읽지 못한 계좌는 매매로 보지 않는다", () => {
  const old = build({ holdings: [hold("20")], trades: [deal("buy", "10", "1000", "2026-11-01")], balances: [balance("2026-12-05", "10"), balance("2026-12-10", "20")] });
  assert.deepEqual([old.episodes[0].trades.length, old.episodes[0].isPartial], [1, true]);
  assert.deepEqual(build({ accounts: [account(1, { synced_at: null })], holdings: [hold("10")], balances: [balance("2026-12-29")] }).episodes, []);
});

/* ── 결과 ───────────────────────────────────────────────────── */

const index = { dates: ["2026-12-01", "2026-12-10", "2026-12-20", TODAY], values: [100, 110, null, 132] };

test("같은 날 같은 금액으로 지수를 사고판 것과 비교한다", () => {
  const trades = [deal("buy", "10", "1000", "2026-12-01"), deal("sell", "5", "600", "2026-12-10")];
  const { episodes } = build({ holdings: [hold("5")], trades });
  const { profit, market } = resultOf(episodes[0], index);
  near(profit, (600 + 5 * 120) / 1000 - 1);
  near(market, (5 * 110 + 5 * 132) / 1000 - 1);
  assert.equal(resultOf(episodes[0], null).market, null);
  assert.equal(resultOf(episodes[0], { dates: ["2026-10-01"], values: [100] }).market, null); // 오래된 값은 쓰지 않는다
});

test("끝난 거래의 요약과 이유별 결과", () => {
  assert.deepEqual(summarize([]), { count: 0, winRate: null, profit: null, excess: null });
  const item = (profit, market, reasons) => ({ episode: { trades: [{ flow: "buy", note: reasons && { reasons } }] }, result: { profit, market } });
  const items = [item(0.2, 0.1, ["industry", "news"]), item(-0.1, null, ["industry"]), item(null, null, ["news"]), item(0.5, 0, null)];
  const { count, winRate, profit, excess } = summarize(items.map(({ result }) => result));
  assert.equal(count, 3);
  near(winRate, 2 / 3);
  near(profit, 0.2);
  near(excess, 0.3);
  assert.deepEqual(byReason(items, "buy").map(({ name, count: amount }) => [name, amount]), [["산업 전망", 2], ["기사·뉴스", 1]]);
});

/* ── 이유 ───────────────────────────────────────────────────── */

const note = (traded_on, more = {}) => ({ stock: "KRW|005930", traded_on, flow: "buy", reasons: ["industry"], memo: "메모", follow_up: "기준", ...more });

test("적은 이유를 매매에 잇고, 날짜가 며칠 달라져도 잃지 않는다", () => {
  const rows = { holdings: [hold("10")], trades: [deal("buy", "10", "1000", "2026-12-20")] };
  assert.equal(build(rows, [note("2026-12-20")]).episodes[0].trades[0].note.memo, "메모");
  assert.equal(build(rows, [note("2026-12-22")]).episodes[0].trades[0].note.traded_on, "2026-12-22");
  // 날짜가 같은 기록이 먼저이고, 이을 곳이 없는 기록은 따로 준다.
  const { episodes, orphans } = build(rows, [note("2026-12-21", { memo: "다른" }), note("2026-12-20"), note("2026-12-20", { flow: "sell" })]);
  assert.equal(episodes[0].trades[0].note.memo, "메모");
  assert.equal(orphans.length, 2);
});

test("최근에 사고판 이유가 없으면 알린다", () => {
  const trades = [deal("buy", "4", "400", "2026-12-28"), deal("buy", "3", "300", "2026-12-27"), deal("buy", "3", "300", "2026-12-01")];
  const { episodes } = build({ holdings: [hold("10")], trades }, [note("2026-12-27")]);
  const waiting = unexplained(episodes, 7, TODAY);
  assert.deepEqual(waiting.map(({ id }) => id), ["KRW|005930|2026-12-28|buy"]);
  assert.deepEqual(reminderOf(waiting), { title: "사고판 이유를 적어 주세요", body: "가: 2026-12-28 매수", path: "journal" });
});

test("AI 에게 줄 글에는 이유가 들어가고 금액과 수량, 계좌는 들어가지 않는다", () => {
  const { episodes } = build({ holdings: [hold("7")], trades: [deal("buy", "7", "98765", "2026-12-20")] }, [note("2026-12-20")]);
  const text = journalText(episodes.map((episode) => ({ episode, result: { profit: 0.123, market: null }, indexName: "코스피" })));
  assert.match(text, /## 가 \(보유 중\)/);
  assert.match(text, /12\.3%, 같은 때 코스피: 모름/);
  assert.match(text, /2026-12-20 매수: \[산업 전망\] \/ 메모 \/ 틀렸다고 볼 기준: 기준/);
  assert.doesNotMatch(text, /98765|0000|7주/);
});
