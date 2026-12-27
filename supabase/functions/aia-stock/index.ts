/**
 * 미리 모아 두지 않은 종목을 접속할 때 바로 조회한다. 로그인한 사용자만 쓸 수 있다.
 *
 *   GET ?view=search&q=삼성전자
 *   GET ?view=chart|profile|financials|analysts|news&symbol=005930.KS
 */

import { signedInUser } from "./session.js";
import * as sources from "./sources.js";
import { marketOf } from "./stock.js";

// 로그인 여부를 따로 확인하고 시세는 공개 정보이므로 오리진은 제한하지 않는다.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const VIEWS = new Map([
  ["chart", sources.chart],
  ["profile", sources.profile],
  ["financials", sources.financials],
  ["analysts", sources.analysts],
  ["news", sources.news],
]);
const MAX_QUERY_LENGTH = 50;

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "GET") return answer(405, { message: "GET 만 지원합니다." });
  try {
    if ((await signedInUser(request.headers, Deno.env.get("SUPABASE_URL"))) === null) {
      return answer(401, { message: "로그인이 필요합니다." });
    }
    const params = new URL(request.url).searchParams;
    const name = params.get("view") ?? "";
    if (name === "search") {
      const query = (params.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
      return answer(200, query ? await sources.search(query) : []);
    }
    const view = VIEWS.get(name);
    if (!view) return answer(404, { message: "없는 주소입니다." });
    const symbol = params.get("symbol") ?? "";
    if (marketOf(symbol) === null) return answer(400, { message: "한국과 미국의 종목 코드만 사용할 수 있습니다." });
    return answer(200, await view(symbol));
  } catch (failure) {
    if (failure instanceof sources.NotFound) return answer(404, { message: "찾을 수 없는 종목입니다. 코드를 확인해 주세요." });
    console.error(failure);
    return answer(502, { message: "데이터를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요." });
  }
});

function answer(status: number, body: unknown) {
  return Response.json(body, { status, headers: CORS });
}
