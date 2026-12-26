/**
 * GitHub Actions 의 수집 작업(engine/collect.py)이 쓰는 창구.
 *
 *   GET     → { symbols: [즐겨찾기한 종목], snapshots: [{kind, key, updated_at}] }
 *   POST    { rows: [{kind, key, payload}] }  → 저장한다
 *   DELETE  → 즐겨찾기에서 뺀 종목의 결과를 지운다
 *
 * Supabase 의 관문은 GitHub 의 토큰을 모르므로 --no-verify-jwt 로 배포하고, 여기서 직접 확인한다.
 */

import { remove, select, upsert } from "./database.js";
import { isCollector } from "./github.js";

const MAX_SYMBOLS = 50; // 수집 시간과 저장 공간의 상한
const STOCK_KINDS = "in.(quote,chart,profile,financials,backtest)";

Deno.serve(async (request) => {
  try {
    if (!(await isCollector(request.headers.get("Authorization")))) return answer(403, { message: "허용되지 않은 요청입니다." });
    if (request.method === "GET") return answer(200, await state());
    if (request.method === "POST") return answer(200, await save(await request.json()));
    if (request.method === "DELETE") return answer(200, await removeUnused());
    return answer(405, { message: "GET, POST, DELETE 만 지원합니다." });
  } catch (failure) {
    return answer(502, { message: failure instanceof Error ? failure.message : "처리하지 못했습니다." });
  }
});

async function favoriteSymbols(): Promise<string[]> {
  const favorites = await select("aia_favorites", { select: "symbol", order: "created_at" });
  return [...new Set<string>(favorites.map(({ symbol }: { symbol: string }) => symbol))].slice(0, MAX_SYMBOLS);
}

async function state() {
  const [symbols, snapshots] = await Promise.all([
    favoriteSymbols(),
    select("aia_snapshots", { select: "kind,key,updated_at" }),
  ]);
  return { symbols, snapshots };
}

async function removeUnused() {
  const kept = (await favoriteSymbols()).map((symbol) => `"${symbol}"`).join(",");
  await remove("aia_snapshots", { kind: STOCK_KINDS, key: `not.in.(${kept})` });
  return {};
}

async function save({ rows }: { rows: { kind: string; key: string; payload: unknown }[] }) {
  const updated_at = new Date().toISOString();
  await upsert("aia_snapshots", rows.map(({ kind, key, payload }) => ({ kind, key, payload, updated_at })));
  return { saved: rows.length };
}

function answer(status: number, body: unknown) {
  return Response.json(body, { status });
}
