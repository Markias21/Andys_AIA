/** 즐겨찾기: 첫 화면의 목록과 종목 화면의 별 단추. */

import { addFavorite, isFavorite, loadFavorites, removeFavorite } from "../api.js";
import { el, messageOf, pending } from "../dom.js";
import { change, direction, price } from "../format.js";
import { isSignedIn } from "../supabase.js";

export function favoriteList() {
  if (!isSignedIn()) {
    return el("p", { class: "note" }, el("a", { class: "link", href: "#/login" }, "로그인"), "하면 즐겨찾기를 쓸 수 있습니다.");
  }
  return pending(loadFavorites(), (favorites) =>
    favorites.length
      ? el("div", { class: "favorites" }, favorites.map(favoriteLink))
      : el("p", { class: "note" }, "종목 화면에서 별 단추를 누르면 여기에 모입니다. 즐겨찾기한 종목은 장이 마감될 때마다 백테스트까지 미리 계산해 둡니다."),
  );
}

function favoriteLink({ symbol, name, quote }) {
  return el(
    "a",
    { href: `#/stock/${symbol}` },
    el("span", {}, name, el("small", {}, symbol)),
    quote ? quoteText(quote) : el("small", {}, "모으기 전"),
  );
}

function quoteText({ closes, currency, date }) {
  const [before, close] = closes;
  const difference = change(close / before - 1);
  return el(
    "span",
    { class: "favorites__price" },
    el("span", {}, price(close, currency), " ", el("span", { class: direction(difference) }, difference)),
    el("small", {}, `${date} 종가`),
  );
}

export function favoriteButton(symbol, name) {
  if (!isSignedIn()) return null;
  const error = el("small", { class: "error", role: "alert" });
  const button = el("button", { class: "star", type: "button", disabled: true, onclick: toggle }, "☆");
  let isOn = false;

  function draw(value) {
    isOn = value;
    button.disabled = false;
    button.textContent = isOn ? "★" : "☆";
    button.setAttribute("aria-pressed", String(isOn));
    button.setAttribute("aria-label", "즐겨찾기");
    button.title = isOn ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가";
  }

  async function toggle() {
    const wanted = !isOn;
    button.disabled = true;
    error.textContent = "";
    try {
      await (wanted ? addFavorite(symbol, name) : removeFavorite(symbol));
      draw(wanted);
    } catch (failure) {
      error.textContent = messageOf(failure);
      draw(isOn);
    }
  }

  isFavorite(symbol).then(draw).catch((failure) => (error.textContent = messageOf(failure)));
  return [button, error];
}
