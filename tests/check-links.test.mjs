import { test } from "node:test";
import assert from "node:assert/strict";
import { USER_AGENT, classifyResult, summarize, toMarkdown } from "../scripts/check-links.mjs";

test("USER_AGENT 必须是纯 ASCII，否则 Node fetch 会报 ByteString 错误", () => {
  assert.match(USER_AGENT, /^[\x20-\x7e]+$/);
  assert.equal(USER_AGENT.includes("校招"), false);
});

test("死链与 WAF 拦截分开判定", () => {
  assert.equal(classifyResult({ ok: true, status: 200 }), "ok");
  for (const status of [404, 410]) assert.equal(classifyResult({ ok: false, status }), "dead");
  for (const status of [403, 412, 429]) assert.equal(classifyResult({ ok: false, status }), "waf");
  assert.equal(classifyResult({ ok: false, status: null, error: "超时" }), "dead");
  assert.equal(classifyResult({ ok: false, status: 503 }), "other");
});

test("报告拆成两张表，分类计数正确", () => {
  const report = summarize([
    { url: "https://a.example/", ok: true, status: 200, roles: [], batches: [] },
    { url: "https://b.example/", ok: false, status: 404, roles: [], batches: ["b"] },
    { url: "https://c.example/", ok: false, status: 403, roles: [], batches: ["c"] },
    { url: "https://d.example/", ok: false, status: null, error: "超时", roles: [], batches: ["d"] }
  ]);
  assert.equal(report.ok, 1);
  assert.equal(report.dead, 2);
  assert.equal(report.waf, 1);
  const md = toMarkdown(report);
  assert.match(md, /## 确认死链/);
  assert.match(md, /## 疑似反爬拦截/);
  assert.ok(md.includes("https://b.example/"));
  assert.ok(md.includes("https://c.example/"));
});
