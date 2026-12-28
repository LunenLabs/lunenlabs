import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLinks, checkText } from "./checks.mjs";

// Joined here so that no key-shaped text sits in the repository.
const j = (...s) => s.join("");

test("stops private values", () => {
  for (const bad of [
    j("AKIA", "ABCDEFGHIJKLMNOP"),
    j("sk-", "proj-", "abcd1234efgh"),
    j("ghp", "_", "abcdefgh1234"),
    j("AIza", "SyA1234567890abcdefghijklmnopqrstu"),
    j("eyJ", "hbGciOiJIUzI1", ".", "eyJ", "zdWIiOiIxMjM0"),
    j('API_KEY = "', "a1b2c3d4e5f6a7b8c9d0e1", '"'),
    j("CLIENT_SECRET=", "a1b2c3d4e5f6a7b8c9d0e1"),
    j("postgres://", "admin:", "hunter2@", "db/app"),
    j("i-", "0123456789abcdef0"),
    j("sg-", "0123456789abcdef0"),
    j("arn:aws:iam::", "123456789012", ":role/x"),
    "10.0.3.7",
    "54.180.1.2",
    j("ip-10-0-3-7.ap-northeast-2.compute", ".internal"),
    j("db.abc.ap-northeast-2.rds", ".amazonaws.com"),
    j("someone", "@", "company.co.kr"),
    "C:\\Users\\me",
    "/Users/me/app",
  ])
    assert.notDeepEqual(checkText(bad), [], bad);
});

test("says where without repeating the value", () => {
  const key = j("ghp", "_", "abcdefgh1234");
  assert.deepEqual(checkText(`one\n${key}`), ["line 2: API token"]);
});

test("lets ordinary examples through", () => {
  for (const ok of [
    "127.0.0.1",
    "0.0.0.0",
    "169.254.169.254",
    "203.0.113.9",
    "user@example.com",
    "uses: actions/checkout@v4",
    "npm i workflow@latest",
    "TOSS_CLIENT_SECRET=",
    'client_secret: str = os.getenv("TOSS_CLIENT_SECRET", "")',
    "postgres://${USER}:${PASSWORD}@db/app",
    "https://blog.lunenlabs.com/taecho",
    "버전 1.2.0",
  ])
    assert.deepEqual(checkText(ok), [], ok);
});

test("stops LunenLabs being called a company, not every use of the word", () => {
  for (const bad of ["우리 회사는", "당사는", "루넨랩스는 작은 회사입니다", "스타트업 LunenLabs"]) assert.notDeepEqual(checkText(bad), [], bad);
  for (const ok of ["다른 회사의 API", "루넨랩스는 개인 프로젝트입니다. 회사마다 규칙이 다릅니다.", "해당사항"]) assert.deepEqual(checkText(ok), [], ok);
});

test("finds links that lead nowhere", () => {
  const exists = (p) => ["/taecho", "/taecho/one", "/games/a.jpg"].includes(p);
  assert.deepEqual(checkLinks("[a](/taecho/one) [b](/taecho/one#s2) [c](/taecho/) [d](https://example.com) ![e](/games/a.jpg)", "/games/a.jpg", exists), []);
  assert.equal(checkLinks("[a](/taecho/two)", undefined, exists).length, 1);
  assert.equal(checkLinks("[a](two)", undefined, exists).length, 1);
  assert.equal(checkLinks("x", "/games/b.jpg", exists).length, 1);
  assert.deepEqual(checkLinks("```\n[a](/taecho/two)\n```", undefined, exists), []);
});
