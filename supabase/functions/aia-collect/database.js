/** 서버 전용 키로 aia_ 테이블을 읽고 쓴다. RLS 를 거치지 않으므로 이 폴더 밖에서는 쓰지 않는다. */

const TIMEOUT_MS = 20_000;

export const select = (table, query) => request("GET", table, query);
export const remove = (table, query) => request("DELETE", table, query);
export const upsert = (table, rows) => request("POST", table, {}, rows);

async function request(method, table, query, body) {
  const url = `${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}?${new URLSearchParams(query)}`;
  const response = await fetch(url, {
    method,
    headers: { ...credentials(), "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({}));
    throw new Error(message ?? `${table} 요청이 실패했습니다. (${response.status})`);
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
