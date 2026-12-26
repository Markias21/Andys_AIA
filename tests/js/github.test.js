import assert from "node:assert/strict";
import { test } from "node:test";

import { AUDIENCE, isCollector } from "../../supabase/functions/aia-collect/github.js";

const NOW = 1_800_000_000;
const CLAIMS = {
  iss: "https://token.actions.githubusercontent.com",
  aud: AUDIENCE,
  repository_id: "1512050168",
  ref: "refs/heads/main",
  job_workflow_ref: "Markias21/Andys_AIA/.github/workflows/collect.yml@refs/heads/main",
  nbf: NOW - 10,
  exp: NOW + 300,
};
const ALGORITHM = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const newKeys = () =>
  crypto.subtle.generateKey({ ...ALGORITHM, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]);

const keys = await newKeys();
const loadKeys = async () => [{ ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "k" }];

async function token(claims, { signer = keys, header = { alg: "RS256", kid: "k" } } = {}) {
  const encode = (value) => Buffer.from(value).toString("base64url");
  const body = [header, claims].map((part) => encode(JSON.stringify(part))).join(".");
  const signature = await crypto.subtle.sign(ALGORITHM, signer.privateKey, new TextEncoder().encode(body));
  return `Bearer ${body}.${encode(new Uint8Array(signature))}`;
}

const check = (authorization) => isCollector(authorization, { now: NOW, loadKeys });

test("이 저장소의 수집 작업은 받아들인다", async () => {
  assert.equal(await check(await token(CLAIMS)), true);
});

test("다른 곳에서 온 토큰은 거절한다", async () => {
  const wrong = {
    iss: "https://evil.example",
    aud: "sts.amazonaws.com",
    repository_id: "1",
    ref: "refs/pull/1/merge",
    job_workflow_ref: "Markias21/Andys_AIA/.github/workflows/pages.yml@refs/heads/main",
    exp: NOW - 120,
    nbf: NOW + 120,
  };
  for (const [name, value] of Object.entries(wrong)) assert.equal(await check(await token({ ...CLAIMS, [name]: value })), false, name);
  for (const name of Object.keys(wrong)) assert.equal(await check(await token({ ...CLAIMS, [name]: undefined })), false, `${name} 없음`);
});

test("서명이 맞지 않으면 거절한다", async () => {
  assert.equal(await check(await token(CLAIMS, { signer: await newKeys() })), false);
  assert.equal(await check(await token(CLAIMS, { header: { alg: "none", kid: "k" } })), false);
  assert.equal(await check(await token(CLAIMS, { header: { alg: "RS256", kid: "other" } })), false);
  const [head, , signature] = (await token({ ...CLAIMS, repository_id: "1" })).split(".");
  const payload = (await token(CLAIMS)).split(".")[1];
  assert.equal(await check([head, payload, signature].join(".")), false);
});

test("토큰이 아닌 값도 거절한다", async () => {
  for (const value of [null, "", "Bearer ", "Bearer a.b.c", "Bearer sb_publishable_x"]) assert.equal(await check(value), false);
});
