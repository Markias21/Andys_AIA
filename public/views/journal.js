/** 매매 기록: 계좌에서 자동으로 만든 거래 목록과, 직접 적는 이유. */

import { loadJournal, removeNote, saveNote } from "../api.js";
import { card, choices, el, messageOf, pending, table, termLabel, tile } from "../dom.js";
import { change, count, direction, percent, price } from "../format.js";
import { byReason, daysBetween, FEW_TRADES, journalText, koreanDay, REASONS, resultOf, summarize, unexplained } from "../journal.js";
import { isSignedIn } from "../supabase.js";

const RECENT_DAYS = 30; // 이보다 오래된 매매의 이유는 먼저 묻지 않는다
const TEXT_LIMIT = 2000;
const SIDES = { buy: "매수", sell: "매도" };
const PROMPTS = {
  buy: { memo: "왜 샀나요?", follow_up: "어떻게 되면 판단이 틀렸다고 볼까요?" },
  sell: { memo: "왜 팔았나요?", follow_up: "이 거래에서 배운 점은 무엇인가요?" },
};

export function journalView() {
  if (!isSignedIn()) return card("매매 기록", el("p", { class: "note" }, el("a", { class: "link", href: "#/login" }, "로그인"), "하면 계좌의 매매 기록을 볼 수 있습니다."));
  const root = el("div", { class: "stack" });
  const draw = async () => root.replaceChildren(...sections(await loadJournal(), draw));
  root.append(pending(loadJournal(), (data) => sections(data, draw), "매매 내역을 불러오는 중입니다."));
  return root;
}

function sections({ journal, indexes, canWrite, hasAccounts }, redraw) {
  const { episodes, orphans } = journal;
  if (!episodes.length) {
    const reason = hasAccounts ? "아직 매매 내역이 없습니다. PIA의 PC 실행기가 증권사에서 내역을 가져오면 여기에 나옵니다." : "PIA에서 액티브 투자를 만들고 계좌를 등록하면 매매 기록이 자동으로 만들어집니다.";
    return [card("매매 기록", el("p", { class: "note" }, reason))];
  }
  const items = episodes.map((episode) => {
    const index = indexes.get(episode.currency);
    return { episode, result: resultOf(episode, index?.series ?? null), indexName: index?.name };
  });
  const closed = items.filter(({ episode }) => !episode.isOpen);
  const waiting = unexplained(episodes, RECENT_DAYS);
  const editor = canWrite ? (trade) => noteEditor(trade, redraw) : () => null;
  return [
    card(termLabel("매매 기록"), summaryTiles(summarize(closed.map(({ result }) => result)))),
    !canWrite && el("p", { class: "warning" }, "이유를 저장할 표가 아직 없습니다. PC에서 PC_TODO.md의 명령을 실행하면 이유를 적을 수 있습니다."),
    canWrite && waiting.length > 0 && card("이유를 적어 주세요", el("p", { class: "note" }, "기억이 생생할 때 적어야 나중에 도움이 됩니다."), waiting.map((trade) => tradeRow(trade, editor, trade.name))),
    card("거래", episodeList(items, editor)),
    reasonCard(closed),
    card("AI로 돌아보기", copyBox(items)),
    orphans.length > 0 && card("이을 매매를 찾지 못한 기록", orphans.map((note) => orphanRow(note, redraw))),
  ].filter(Boolean);
}

/* ── 요약 ───────────────────────────────────────────────────── */

const colored = (ratio, unit = "") => {
  const text = change(ratio) + (ratio === null ? "" : unit);
  return el("span", { class: direction(text) }, text);
};

function summaryTiles({ count: finished, winRate, profit, excess }) {
  return [
    el(
      "div",
      { class: "tiles" },
      tile("끝난 거래", `${count(finished)}건`),
      tile("이익을 낸 비율", percent(winRate)),
      tile("평균 수익률", colored(profit)),
      tile(termLabel("지수 대비"), colored(excess, "p")),
    ),
    finished < FEW_TRADES && el("p", { class: "note" }, `끝난 거래가 ${FEW_TRADES}건보다 적어 아직은 우연일 가능성이 큽니다.`),
  ].filter(Boolean);
}

function reasonCard(closed) {
  const tables = Object.entries(SIDES)
    .map(([flow, side]) => ({ side, rows: byReason(closed, flow) }))
    .filter(({ rows }) => rows.length);
  if (!tables.length) return null;
  return card(
    "이유별 결과",
    tables.map(({ side, rows }) => table([`${side} 이유`, "거래", "평균 수익률", "지수 대비"], rows.map((row) => [row.name, `${row.count}건`, colored(row.profit), colored(row.excess, "p")]))),
  );
}

/* ── 거래 목록 ──────────────────────────────────────────────── */

function episodeList(items, editor) {
  const slot = el("div");
  const filters = { all: () => true, open: ({ episode }) => episode.isOpen, closed: ({ episode }) => !episode.isOpen };
  const show = (name) => {
    const found = items.filter(filters[name]);
    slot.replaceChildren(...(found.length ? found.map((item) => episodeRow(item, editor)) : [el("p", { class: "note" }, "해당하는 거래가 없습니다.")]));
  };
  show("all");
  return [choices("거래 상태", [["all", "전체"], ["open", "보유 중"], ["closed", "끝남"]], "all", show), slot];
}

function episodeRow({ episode, result, indexName }, editor) {
  const { name, trades, isOpen, isPartial, startedOn, endedOn } = episode;
  const days = startedOn && daysBetween(startedOn, endedOn ?? koreanDay(Date.now()));
  const period = [startedOn ?? "시작일 모름", isOpen ? "보유 중" : endedOn].join(" ~ ");
  const missing = trades.filter(({ note }) => !note).length;
  return el(
    "details",
    { class: "episode" },
    el(
      "summary",
      {},
      el("span", { class: "episode__name" }, name, el("small", {}, [period, days !== null && `${days}일`, missing > 0 && `이유 ${missing}건 없음`].filter(Boolean).join(" · "))),
      el("span", { class: "episode__result" }, colored(result.profit), el("small", {}, result.market === null ? "" : `${indexName} ${change(result.market)}`)),
    ),
    isPartial && el("p", { class: "note" }, "내역이 시작되기 전부터 가지고 있었거나 입고, 액면분할처럼 매매가 아닌 변화가 있어 수익률을 계산하지 않았습니다."),
    trades.map((trade) => tradeRow(trade, editor)),
  );
}

function tradeRow(trade, editor, name) {
  const { day, flow, quantity, amount, isPending, note, currency } = trade;
  const facts = [`${count(quantity.toNumber())}주`, amount && price(amount.toNumber(), currency), isPending && "결제 전이라 금액은 나중에 채워집니다"].filter(Boolean).join(" · ");
  return el(
    "div",
    { class: "trade" },
    el("div", {}, name && el("strong", {}, `${name} `), el("span", { class: `level trade__${flow}` }, SIDES[flow]), ` ${day}`, el("small", {}, ` ${facts}`)),
    note && noteText(note, flow),
    editor(trade),
  );
}

function noteText({ reasons, memo, follow_up: followUp }, flow) {
  return el(
    "div",
    { class: "trade__note" },
    reasons.length > 0 && el("p", {}, reasons.map((code) => el("span", { class: "level" }, REASONS[flow][code]))),
    memo && el("p", {}, memo),
    followUp && el("p", {}, el("small", {}, flow === "buy" ? "틀렸다고 볼 기준: " : "배운 점: "), followUp),
  );
}

/* ── 이유 적기 ──────────────────────────────────────────────── */

function noteEditor(trade, redraw) {
  const slot = el("div");
  const close = () => slot.replaceChildren(el("button", { class: "plain link trade__edit", type: "button", onclick: open }, trade.note ? "고치기" : `${SIDES[trade.flow]} 이유 적기`));
  function open() {
    slot.replaceChildren(noteForm(trade, redraw, close));
  }
  close();
  return slot;
}

function noteForm({ stock, day, flow, note }, redraw, close) {
  const boxes = Object.entries(REASONS[flow]).map(([code, name]) => [code, el("input", { type: "checkbox", checked: note?.reasons.includes(code) }), name]);
  const area = (name) => {
    const input = el("textarea", { rows: 3, maxlength: TEXT_LIMIT });
    input.value = note?.[name] ?? "";
    return input;
  };
  const [memo, followUp] = [area("memo"), area("follow_up")];
  const error = el("p", { class: "error", role: "alert" });
  const button = el("button", { class: "btn" }, "저장");

  async function save(event) {
    event.preventDefault();
    const reasons = boxes.filter(([, box]) => box.checked).map(([code]) => code);
    const written = { memo: memo.value.trim(), follow_up: followUp.value.trim() };
    if (!reasons.length && !written.memo && !written.follow_up) {
      error.textContent = "이유를 고르거나 적어 주세요.";
      return;
    }
    button.disabled = true;
    try {
      // 결제 전에 적은 기록은 그때의 날짜를 그대로 쓴다.
      await saveNote({ stock, traded_on: note?.traded_on ?? day, flow, reasons, ...written });
      await redraw();
    } catch (failure) {
      error.textContent = messageOf(failure);
      button.disabled = false;
    }
  }

  return el(
    "form",
    { class: "note-form", onsubmit: save },
    el("div", { class: "note-form__reasons" }, boxes.map(([, box, name]) => el("label", { class: "check" }, box, name))),
    el("label", { class: "field" }, PROMPTS[flow].memo, memo),
    el("label", { class: "field" }, PROMPTS[flow].follow_up, followUp),
    error,
    el("div", {}, button, el("button", { class: "plain", type: "button", onclick: close }, "취소")),
  );
}

function orphanRow(note, redraw) {
  const error = el("p", { class: "error", role: "alert" });
  const discard = async () => {
    if (!confirm("이 기록을 지울까요? 되돌릴 수 없습니다.")) return;
    try {
      await removeNote(note);
      await redraw();
    } catch (failure) {
      error.textContent = messageOf(failure);
    }
  };
  return el(
    "div",
    { class: "trade" },
    el("div", {}, note.stock.split("|")[1], ` ${SIDES[note.flow]} ${note.traded_on}`),
    noteText(note, note.flow),
    el("button", { class: "plain link trade__edit", type: "button", onclick: discard }, "지우기"),
    error,
  );
}

/* ── AI 로 돌아보기 ─────────────────────────────────────────── */

function copyBox(items) {
  const status = el("p", { class: "note", role: "status" });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(journalText(items));
      status.textContent = "복사했습니다. 클로드에 붙여 넣으세요.";
    } catch {
      status.textContent = "복사하지 못했습니다. 브라우저에서 클립보드를 허용해 주세요.";
    }
  };
  return [
    el("p", { class: "note" }, "모든 거래와 이유를 분석해 달라는 부탁과 함께 복사합니다. 종목, 날짜, 수익률, 적은 글이 들어가고 계좌와 금액, 수량은 들어가지 않습니다."),
    el("div", {}, el("button", { class: "btn", type: "button", onclick: copy }, "클로드에게 물어볼 글 복사")),
    status,
  ];
}
