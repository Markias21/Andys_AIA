/** 휴대폰 알림을 켜고 끄는 카드. */

import { loadAlertStatus } from "../api.js";
import { isLocal } from "../config.js";
import { card, el, messageOf, pending } from "../dom.js";
import { notificationState, turnOffNotifications, turnOnNotifications } from "../notifications.js";

const TITLE = "휴대폰 알림";
const NOT_FOUND = 404;
const STATES = {
  unsupported: "이 브라우저에서는 알림을 받을 수 없습니다. 아이폰이라면 Safari의 공유 메뉴에서 '홈 화면에 추가'한 뒤 그 앱에서 켜 주세요.",
  blocked: "알림이 차단되어 있습니다. 브라우저의 사이트 설정에서 알림을 허용해 주세요.",
  off: "켜 두면 한국과 미국의 장이 마감된 뒤 잔고를 확인해, 팔 때가 된 종목이 있으면 알려 드립니다.",
  on: "이 기기에서 알림을 받고 있습니다. 같은 이유로는 한 번만 알립니다.",
};

export function alertCard() {
  if (isLocal) return card(TITLE, el("p", { class: "note" }, "알림은 휴대폰에서 이 화면을 열어 켤 수 있습니다."));
  return card(TITLE, pending(load(), content));
}

async function load() {
  try {
    const [state, status] = await Promise.all([notificationState(), loadAlertStatus()]);
    return { state, status };
  } catch (failure) {
    // 테이블을 아직 만들지 않았다.
    if (failure.status === NOT_FOUND) return { state: null };
    throw failure;
  }
}

function content({ state, status }) {
  if (state === null) return el("p", { class: "note" }, "아직 준비되지 않았습니다. PC에서 알림 함수를 배포하면 켤 수 있습니다.");
  const slot = el("div", { class: "stack" });
  const error = el("p", { class: "error", role: "alert" });
  const isOn = state === "on";
  const button = el("button", { class: isOn ? "plain" : "btn", type: "button", onclick: toggle }, isOn ? "알림 끄기" : "이 기기에서 알림 받기");

  async function toggle() {
    button.disabled = true;
    error.textContent = "";
    try {
      await (isOn ? turnOffNotifications() : turnOnNotifications());
      slot.replaceChildren(content({ state: isOn ? "off" : "on", status }));
    } catch (failure) {
      error.textContent = failure.status === NOT_FOUND ? "알림 함수가 아직 배포되지 않았습니다." : messageOf(failure);
      button.disabled = false;
    }
  }

  slot.append(el("p", { class: "note" }, STATES[state]));
  if (isOn && status) slot.append(el("p", { class: "note" }, statusText(status)));
  if (isOn || state === "off") slot.append(el("div", {}, button), error);
  return slot;
}

function statusText({ checked_at: at, unchecked }) {
  const time = new Date(at).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `마지막 확인: ${time}${unchecked.length ? `. 종가나 매입 금액을 몰라 확인하지 못한 종목: ${unchecked.join(", ")}` : ""}`;
}
