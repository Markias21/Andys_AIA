/** 로그인 화면. 계정은 PFmanager, PIA 와 함께 쓰며 이 앱에는 가입 기능이 없다. */

import { card, el, messageOf } from "../dom.js";
import { signIn } from "../supabase.js";

export function loginView() {
  const error = el("p", { class: "error", role: "alert" });
  const button = el("button", { class: "btn", type: "submit" }, "로그인");
  const field = (label, attributes) => el("label", { class: "field" }, label, el("input", { required: true, ...attributes }));

  async function submit(event) {
    event.preventDefault();
    const { email, password } = Object.fromEntries(new FormData(event.currentTarget));
    error.textContent = "";
    button.disabled = true;
    try {
      await signIn(email.trim(), password);
    } catch (failure) {
      error.textContent = messageOf(failure);
      button.disabled = false;
    }
  }

  return el(
    "div",
    { class: "login" },
    card(
      "로그인",
      el("p", { class: "note" }, "PFmanager, PIA와 같은 계정을 사용합니다."),
      el(
        "form",
        { class: "stack", onsubmit: submit },
        field("이메일", { name: "email", type: "email", autocomplete: "email" }),
        field("비밀번호", { name: "password", type: "password", autocomplete: "current-password" }),
        error,
        button,
      ),
    ),
  );
}
