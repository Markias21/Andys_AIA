/** Supabase 의 로그인, 테이블, Edge Function 을 fetch 로 부른다. Andys_PIA 의 public/supabase.js 를 줄인 것이다. */

import { SUPABASE_KEY, SUPABASE_URL } from "./config.js";
import { ApiError } from "./errors.js";

// PIA 와 주소(오리진)가 같아 브라우저 저장소를 함께 쓰므로 이름을 구분한다.
const SESSION_KEY = "aia.session";
const REFRESH_MARGIN_SECONDS = 60;
const MESSAGES = { "Invalid login credentials": "이메일 또는 비밀번호가 올바르지 않습니다." };

// 방금 받은 토큰을 "미래에 발급되었다" 며 거부하는 Supabase 의 알려진 결함(PGRST303). 잠시 뒤 다시 보내면 된다.
const EARLY_TOKEN = "PGRST303";
const EARLY_TOKEN_DELAYS_MS = [1_000, 2_000, 4_000];

/** 로그인하거나 로그인이 풀리면 이 이름의 이벤트가 window 에 온다. */
export const SESSION_EVENT = "aia-session";

/* ── 로그인 ─────────────────────────────────────────────────── */

export const isSignedIn = () => readSession() !== null;

export async function signIn(email, password) {
  saveSession(await requestToken("password", { email, password }));
  dispatchEvent(new Event(SESSION_EVENT));
}

export function signOut() {
  const session = readSession();
  endSession();
  // 계정을 다른 앱과 함께 쓰므로 이 로그인만 끝낸다. scope 를 빼면 모든 앱에서 로그아웃된다.
  send("/auth/v1/logout?scope=local", { method: "POST", token: session.access_token }).catch(() => undefined);
}

function endSession() {
  localStorage.removeItem(SESSION_KEY);
  dispatchEvent(new Event(SESSION_EVENT));
}

function readSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}

function saveSession({ access_token, refresh_token, expires_in }) {
  const session = { access_token, refresh_token, expires_at: Date.now() / 1000 + expires_in };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

const requestToken = (type, body) => send(`/auth/v1/token?grant_type=${type}`, { method: "POST", body });

let refreshing = null;

async function accessToken() {
  const session = readSession();
  if (session === null) throw new ApiError("로그인이 필요합니다.", 401);
  if (session.expires_at - REFRESH_MARGIN_SECONDS > Date.now() / 1000) return session.access_token;
  // 갱신 토큰은 한 번 쓰면 바뀌므로 여러 요청이 동시에 나가도 한 번만 갱신한다.
  refreshing ??= refresh(session).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function refresh({ refresh_token }) {
  try {
    return saveSession(await requestToken("refresh_token", { refresh_token })).access_token;
  } catch (failure) {
    // 거부당한 경우에만 로그아웃한다. 연결 문제라면 로그인을 유지한다.
    if (failure.status >= 400 && failure.status < 500 && failure.status !== 429) endSession();
    throw failure;
  }
}

/* ── 데이터 ─────────────────────────────────────────────────── */

export const select = (table, query) => rest("GET", table, query);
export const remove = (table, query) => rest("DELETE", table, query);
/** 이미 있는 행이면 그대로 둔다. */
export const insert = (table, row) => rest("POST", table, {}, row);
/** 이미 있는 행이면 고친다. */
export const upsert = (table, row) => rest("POST", table, {}, row, "merge-duplicates");

const PAGE_ROWS = 1000; // Supabase 가 한 번에 주는 최대 행 수

export async function selectAll(table, query) {
  const rows = [];
  for (;;) {
    const page = await select(table, { ...query, limit: String(PAGE_ROWS), offset: String(rows.length) });
    rows.push(...page);
    if (page.length < PAGE_ROWS) return rows;
  }
}

export async function callFunction(name, query = {}, method = "GET") {
  return send(`/functions/v1/${name}?${new URLSearchParams(query)}`, { method, token: await accessToken() });
}

async function rest(method, table, query, body, onConflict) {
  const path = `/rest/v1/${table}?${new URLSearchParams(query)}`;
  const token = await accessToken();
  for (const delay of EARLY_TOKEN_DELAYS_MS) {
    try {
      return await send(path, { method, token, body, onConflict });
    } catch (failure) {
      if (failure.code !== EARLY_TOKEN) throw failure;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return send(path, { method, token, body, onConflict });
}

async function send(path, { method = "GET", token, body, onConflict = "ignore-duplicates" }) {
  const headers = { apikey: SUPABASE_KEY };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) Object.assign(headers, { "Content-Type": "application/json", Prefer: `resolution=${onConflict}` });
  let response;
  try {
    response = await fetch(SUPABASE_URL + path, { method, headers, body: body && JSON.stringify(body) });
  } catch {
    throw new ApiError(navigator.onLine ? "서버에 연결하지 못했습니다." : "인터넷에 연결되어 있지 않습니다.");
  }
  const payload = await response.json().catch(() => null); // 저장과 삭제는 본문 없이 답한다
  if (response.ok) return payload;
  const reason = payload?.message ?? payload?.msg ?? payload?.error_description;
  const failure = new ApiError(MESSAGES[reason] ?? reason ?? `요청을 처리하지 못했습니다. (${response.status})`, response.status);
  failure.code = payload?.code;
  throw failure;
}
