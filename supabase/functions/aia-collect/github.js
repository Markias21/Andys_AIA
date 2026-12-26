/**
 * GitHub Actions 가 보낸 요청인지 확인한다.
 *
 * GitHub 는 실행마다 어느 저장소의 어느 작업인지 적은 토큰(OIDC)에 서명해 준다. 그 서명을 확인하므로
 * 저장소에 비밀 키를 등록하지 않아도 된다. 이 저장소의 main 에 있는 수집 작업만 받아들인다.
 *
 * Edge Function(Deno)과 테스트(Node)가 함께 쓰므로 Deno API 를 여기에 두지 않는다.
 */

export const AUDIENCE = "andys-aia-collect";

const ISSUER = "https://token.actions.githubusercontent.com";
const KEYS_URL = `${ISSUER}/.well-known/jwks`;
const REPOSITORY_ID = "1512050168"; // Markias21/Andys_AIA. 이름과 달리 바뀌거나 다시 쓰이지 않는다
const BRANCH = "refs/heads/main";
const WORKFLOW = "/.github/workflows/collect.yml@refs/heads/main";
const CLOCK_SKEW_SECONDS = 60;
const TIMEOUT_MS = 5_000;

export async function isCollector(authorization, { now = Date.now() / 1000, loadKeys = fetchKeys } = {}) {
  const [header, payload, signature] = (authorization ?? "").replace(/^Bearer /, "").split(".");
  if (!signature) return false;
  let head;
  let claims;
  try {
    [head, claims] = [header, payload].map((part) => JSON.parse(new TextDecoder().decode(decode(part))));
  } catch {
    return false;
  }
  if (head.alg !== "RS256" || !isAllowed(claims, now)) return false;

  const jwk = (await loadKeys()).find(({ kid }) => kid === head.kid);
  if (!jwk) return false;
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, algorithm, false, ["verify"]);
  return crypto.subtle.verify(algorithm, key, decode(signature), new TextEncoder().encode(`${header}.${payload}`));
}

function isAllowed(claims, now) {
  return (
    claims.iss === ISSUER &&
    claims.aud === AUDIENCE &&
    claims.repository_id === REPOSITORY_ID &&
    claims.ref === BRANCH &&
    String(claims.job_workflow_ref).endsWith(WORKFLOW) &&
    claims.exp > now - CLOCK_SKEW_SECONDS &&
    claims.nbf < now + CLOCK_SKEW_SECONDS
  );
}

async function fetchKeys() {
  const response = await fetch(KEYS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error("GitHub 의 공개 키를 받지 못했습니다.");
  return (await response.json()).keys;
}

function decode(text) {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (letter) => letter.charCodeAt(0));
}
