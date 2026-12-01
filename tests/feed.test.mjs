import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAtomFeed, escapeXml, atomTimestamp, entrySummary } from "../lib/feed.js";

const NOW = new Date("2026-12-01T00:00:00Z");

function batch(overrides = {}) {
  return {
    id: "test-1",
    company: "示例企业",
    batchName: "2027 秋招",
    season: "autumn",
    employmentType: "graduate",
    positions: ["后端", "前端"],
    locations: ["上海"],
    deadline: "2026-12-20",
    verifiedAt: "2026-11-20",
    sourceStatus: "open",
    sources: [
      {
        title: "官方公告",
        url: "https://example.com/announcement",
        sourceType: "official-site",
        publishedAt: "2026-11-01",
      },
    ],
    editions: ["2027"],
    majors: [],
    applyUrl: "https://example.com/apply",
    ...overrides,
  };
}

test("XML 转义", () => {
  assert.equal(escapeXml('a&b<c>"d"\'e'), "a&amp;b&lt;c&gt;&quot;d&quot;&apos;e");
  assert.equal(escapeXml(null), "");
});

test("时间戳补成 RFC 3339 北京时间", () => {
  assert.equal(atomTimestamp("2026-11-20"), "2026-11-20T00:00:00+08:00");
  assert.match(atomTimestamp(null, NOW), /^2026-12-01T00:00:00/);
});

test("只收录已核验批次，按核验时间倒序", () => {
  const xml = buildAtomFeed({
    batches: [
      batch({ id: "old", verifiedAt: "2026-11-01" }),
      batch({ id: "new", verifiedAt: "2026-11-25" }),
      batch({ id: "unverified", verifiedAt: null }),
    ],
    meta: { projectTitle: "职来", staleAfterDays: 7 },
    now: NOW,
    today: "2026-12-01",
  });
  assert.equal((xml.match(/<entry>/g) ?? []).length, 2);
  assert.equal(xml.includes("unverified"), false);
  const firstId = xml.indexOf("b/new");
  const secondId = xml.indexOf("b/old");
  assert.ok(firstId > 0 && secondId > firstId, "新的批次应排在前面");
  assert.match(xml, /<updated>2026-11-25T00:00:00\+08:00<\/updated>/);
  assert.match(xml, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
});

test("标题与摘要里的特殊字符被转义", () => {
  const xml = buildAtomFeed({
    batches: [batch({ company: "A&B <科技>", batchName: "研发\"岗\"" })],
    meta: { projectTitle: "职来", staleAfterDays: 7 },
    now: NOW,
    today: "2026-12-01",
  });
  assert.equal(xml.includes("A&amp;B &lt;科技&gt;"), true);
  assert.equal(xml.includes("研发&quot;岗&quot;"), true);
  assert.equal(xml.includes("<科技>"), false);
});

test("摘要包含类型、城市、截止与状态", () => {
  const summary = entrySummary(batch({ verifiedAt: "2026-11-29" }), "2026-12-01", 7);
  assert.match(summary, /秋招 · 校招全职/);
  assert.match(summary, /上海/);
  assert.match(summary, /截止 2026\/12\/20/);
  assert.match(summary, /状态：当前可投/);
});

test("没有可收录批次时给一条占位 entry", () => {
  const xml = buildAtomFeed({ batches: [], meta: {}, now: NOW, today: "2026-12-01" });
  assert.equal((xml.match(/<entry>/g) ?? []).length, 1);
  assert.match(xml, /暂无已核验批次/);
  assert.ok(xml.endsWith("</feed>\n"));
});

test("优先只收录未截止批次", () => {
  const xml = buildAtomFeed({
    batches: [
      batch({ id: "open", deadline: "2026-12-20", verifiedAt: "2026-11-20" }),
      batch({ id: "closed", deadline: "2026-10-01", verifiedAt: "2026-11-21" })
    ],
    meta: { staleAfterDays: 7 },
    now: NOW,
    today: "2026-12-01"
  });
  assert.equal(xml.includes("b/open"), true);
  assert.equal(xml.includes("b/closed"), false);
});

test("全库都已截止时降级保留最近 20 条", () => {
  const batches = Array.from({ length: 30 }, (_, i) =>
    batch({
      id: "closed-" + i,
      deadline: "2026-10-01",
      verifiedAt: "2026-11-" + String((i % 28) + 1).padStart(2, "0")
    })
  );
  const xml = buildAtomFeed({ batches, meta: { staleAfterDays: 7 }, now: NOW, today: "2026-12-01" });
  assert.equal((xml.match(/<entry>/g) ?? []).length, 20);
});

test("XML 声明与自链接齐全", () => {
  const xml = buildAtomFeed({
    batches: [batch()],
    meta: {},
    now: NOW,
    feedUrl: "https://jiaqing.fun/career-come/feed.xml",
    siteUrl: "https://jiaqing.fun/career-come/",
  });
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
  assert.equal(xml.includes('rel="self" type="application/atom+xml"'), true);
  assert.equal(xml.includes("https://jiaqing.fun/career-come/feed.xml"), true);
});
