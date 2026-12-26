/** 상단의 종목 검색. */

import { search } from "../api.js";
import { el, messageOf } from "../dom.js";

const DELAY_MS = 200;
const TICKER = /^[A-Z]{1,6}([-.][A-Z]{1,2})?$/;

export function searchBox() {
  const list = el("div", { class: "results", hidden: true });
  const input = el("input", {
    type: "search",
    placeholder: "종목 이름이나 코드",
    "aria-label": "종목 검색",
    autocomplete: "off",
    oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(update, DELAY_MS);
    },
    onfocus: () => (list.hidden = !list.childElementCount),
  });
  const form = el(
    "form",
    {
      class: "search",
      role: "search",
      onsubmit: async (event) => {
        event.preventDefault();
        clearTimeout(timer);
        await update();
        list.querySelector("a")?.click();
      },
      onkeydown: (event) => {
        if (event.key === "Escape") list.hidden = true;
      },
    },
    input,
    list,
  );
  let timer = null;
  let latest = 0;

  async function update() {
    const query = input.value.trim();
    const turn = ++latest;
    let content = [];
    try {
      if (query) content = results(await search(query), query);
    } catch (failure) {
      content = [el("p", { class: "error" }, messageOf(failure))];
    }
    // 늦게 도착한 이전 검색의 결과는 버린다.
    if (turn !== latest) return;
    list.replaceChildren(...content);
    list.hidden = !content.length;
  }

  function results(found, query) {
    if (found.length) return found.map(link);
    const code = query.toUpperCase();
    // 네이버 검색에 나오지 않는 미국 종목(BRK-B 등)은 코드로 바로 연다.
    if (TICKER.test(code)) return [link({ symbol: code.replace(".", "-"), name: `${code} 코드로 열기`, market: "미국" })];
    return [el("p", { class: "note" }, "한국과 미국의 종목 중에서 찾지 못했습니다.")];
  }

  function link({ symbol, name, market }) {
    return el("a", { href: `#/stock/${symbol}`, onclick: close }, el("span", {}, name), el("small", {}, `${symbol} · ${market}`));
  }

  function close() {
    list.hidden = true;
    input.value = "";
    list.replaceChildren();
    input.blur();
  }

  document.addEventListener("click", (event) => {
    if (!form.contains(event.target)) list.hidden = true;
  });
  return form;
}
