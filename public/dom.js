/** DOM 을 만드는 작은 도우미와 여러 화면이 함께 쓰는 조각. */

import { ApiError } from "./errors.js";
import { GLOSSARY } from "./glossary.js";

/** el("div", {class: "card", onclick: f}, "내용"). 글자는 항상 텍스트로 넣는다. */
export function el(tag, attributes = {}, ...children) {
  return fill(document.createElement(tag), attributes, children);
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export function svg(tag, attributes = {}, ...children) {
  return fill(document.createElementNS(SVG_NAMESPACE, tag), attributes, children);
}

function fill(node, attributes, children) {
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

/** 용어 옆의 물음표 단추. 누르면 설명이 뜬다. */
export function help(term) {
  return el("button", { class: "help", type: "button", "aria-label": `${term} 설명 보기`, onclick: () => openHelp(term) }, "?");
}

export function termLabel(text, term = text) {
  return el("span", { class: "term" }, text, help(term));
}

function openHelp(term) {
  const close = () => dialog.close();
  const dialog = el(
    "dialog",
    { class: "dialog", onclose: () => dialog.remove(), onclick: (event) => event.target === dialog && close() },
    el("h2", {}, term),
    GLOSSARY[term].map((text) => el("p", {}, text)),
    el("button", { class: "btn", type: "button", onclick: close }, "확인"),
  );
  document.body.append(dialog);
  dialog.showModal();
}

export function card(title, ...children) {
  return el("section", { class: "card" }, el("h2", { class: "card__title" }, title), children);
}

export function messageOf(failure) {
  if (failure instanceof ApiError) return failure.message;
  console.error(failure);
  return "화면을 만드는 중 문제가 생겼습니다.";
}

/** 데이터를 기다리는 자리. 실패하면 그 자리에만 이유를 보여준다. */
export function pending(promise, render, text = "불러오는 중입니다.") {
  const slot = el("div", { class: "slot" }, el("p", { class: "note" }, text));
  promise
    .then(render)
    .then((content) => slot.replaceChildren(...[content].flat()))
    .catch((failure) => slot.replaceChildren(el("p", { class: "error", role: "alert" }, messageOf(failure))));
  return slot;
}

/** 여러 개 중 하나를 고르는 단추 묶음. */
export function choices(label, options, selected, onSelect) {
  const buttons = options.map(([value, text]) =>
    el(
      "button",
      {
        type: "button",
        "aria-pressed": String(value === selected),
        onclick: (event) => {
          for (const button of buttons) button.setAttribute("aria-pressed", String(button === event.currentTarget));
          onSelect(value);
        },
      },
      text,
    ),
  );
  return el("div", { class: "choices", role: "group", "aria-label": label }, buttons);
}

export function tile(label, value, note) {
  return el(
    "div",
    { class: "tile" },
    el("div", { class: "tile__label" }, label),
    el("div", { class: "tile__value" }, value),
    note && el("div", { class: "tile__note" }, note),
  );
}

export function staleNotice(isStale) {
  return isStale && el("p", { class: "warning" }, "새 시세를 받지 못해 이전에 받은 값을 보여주고 있습니다.");
}

export function partialNotice(isPartial) {
  return isPartial && el("p", { class: "warning" }, "야후가 오래된 자료를 보내 최근에 나온 의견이 빠졌을 수 있습니다. 발표일을 꼭 확인하세요. 다음 수집 때 다시 받습니다.");
}

/** 휴대폰에서 보는, 미리 모아 둔 결과의 시각. PC 에서는 바로 계산하므로 표시하지 않는다. */
export function collectedNote({ collectedAt, isLate }) {
  if (!collectedAt) return null;
  const at = collectedAt.toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  return isLate
    ? el("p", { class: "warning" }, `${at}에 모은 뒤로 새 값이 없습니다. GitHub의 수집 작업이 멈췄는지 확인해 주세요.`)
    : el("p", { class: "note" }, `${at}에 모은 값입니다.`);
}

/** 기사나 리포트의 링크 목록. 주소는 밖에서 온 값이므로 https 만 연다. */
export function articleList(articles) {
  const shown = articles.filter(({ url }) => url.startsWith("https://"));
  if (!shown.length) return el("p", { class: "note" }, "찾은 글이 없습니다.");
  return el(
    "ul",
    { class: "articles" },
    shown.map(({ title, source, at, url, about }) =>
      el(
        "li",
        {},
        el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, title),
        el("small", {}, [about, source, new Date(at).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })].filter(Boolean).join(" · ")),
      ),
    ),
  );
}

export function table(headers, rows) {
  return el(
    "div",
    { class: "table-wrap" },
    el(
      "table",
      {},
      el("thead", {}, el("tr", {}, headers.map((header) => el("th", { scope: "col" }, header)))),
      el("tbody", {}, rows.map((row) => el("tr", {}, row.map((cell) => el("td", {}, cell))))),
    ),
  );
}
