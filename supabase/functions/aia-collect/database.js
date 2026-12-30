/** 서버 전용 키로 테이블을 읽고 쓴다. RLS 를 거치지 않으므로 aia-collect 와 aia-notify 만 쓴다. */

const TIMEOUT_MS = 20_000;
// 방금 만든 토큰을 "미래에 발급되었다" 며 거부하는 Supabase 의 알려진 결함(PGRST303). 잠시 뒤 다시 보내면 된다.
const EARLY_TOKEN = "PGRST303";
const EARLY_TOKEN_DELAYS_MS = [1_000, 2_000, 4_000];

export const select = (table, query) => request("GET", table, query);
export const remove = (table, query) => request("DELETE", table, query);
export const update = (table, query, patch) => request("PATCH", table, query, patch);
export const upsert = (table, rows) => request("POST", table, {}, rows);
export const rpc = (name, query) => request("GET", `rpc/${name}`, query);

async function request(method, table, query, body) {
  for (const delay of EARLY_TOKEN_DELAYS_MS) {
    try {
      return await send(method, table, query, body);
    } catch (failure) {
      if (failure.code !== EARLY_TOKEN) throw failure;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return send(method, table, query, body);
}

async function send(method, table, query, body) {
  const url = `${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}?${new URLSearchParams(query)}`;
  const response = await fetch(url, {
    method,
    headers: { ...credentials(), "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const { message, code } = await response.json().catch(() => ({}));
    throw Object.assign(new Error(message ?? `${table} 요청이 실패했습니다. (${response.status})`), { code });
  }
  return method === "GET" ? response.json() : null;
}

/** 새 방식의 키(sb_secret_)는 apikey 에만 싣고, 예전 방식의 키는 토큰이기도 해서 두 곳에 싣는다. */
function credentials() {
  const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
  if (key) return { apikey: key };
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: legacy, Authorization: `Bearer ${legacy}` };
}
