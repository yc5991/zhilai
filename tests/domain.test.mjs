import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";
import {
  validDate,
  safeUrl,
  formatDate,
  todayCN,
  statusOf,
  joinBatches,
  defaultFilters,
  defaultStatus,
  readFilters,
  writeFilters,
  matches,
  sortBatches,
  calendarEvents,
} from "../lib/domain.js";
const today = "2026-09-11";
const data = fixture();
const batches = joinBatches(data);
const active = batches[0];
const f = defaultFilters(data.meta);
test("real calendar dates and safe textual fallback", () => {
  for (const bad of [
    "2026-02-30",
    "2026-02-29",
    "2026-13-10",
    "2026-9-1",
    "<b>2026</b>",
    null,
  ])
    assert.equal(validDate(bad), false);
  assert.equal(validDate("2028-02-29"), true);
  assert.equal(formatDate("<img src=x onerror=alert(1)>"), "未说明");
});
test("external URLs require a valid public HTTPS hostname without credentials", () => {
  for (const bad of [
    "https://",
    "https:///evil.com",
    "javascript:alert(1)",
    "data:text/html,x",
    "//example.com",
    "https://x@y.com",
    "http://example.com",
    "https://localhost/x",
    "https://127.0.0.1/x",
    "https://a.com/ x",
  ])
    assert.equal(safeUrl(bad), null, bad);
  assert.equal(
    safeUrl("https://www.example.com/jobs?q=test"),
    "https://www.example.com/jobs?q=test",
  );
});
test("Beijing midnight and inclusive deadline day", () => {
  assert.equal(todayCN(new Date("2026-09-10T15:59:59Z")), "2026-09-10");
  assert.equal(todayCN(new Date("2026-09-10T16:00:00Z")), today);
  assert.equal(
    statusOf({ ...active, deadline: today }, today).effective,
    "active",
  );
  assert.equal(
    statusOf({ ...active, deadline: "2026-09-10" }, today).effective,
    "closed",
  );
});
test("默认视图保留当前可投与近 14 天内核验的陈旧记录", () => {
  assert.equal(f.status, "live");
  assert.equal(readFilters(new URLSearchParams(""), data, today).status, "live");
  assert.deepEqual(
    batches.filter((b) => matches(b, f, today, 7)).map((b) => b.id),
    ["test-active", "test-stale", "test-conversion", "test-rolling"],
  );
  // 超过 14 天的陈旧记录不再进入默认视图
  const older = {
    ...active,
    id: "test-old-stale",
    verifiedAt: new Date(Date.parse(today) - 15 * 86400000)
      .toISOString()
      .slice(0, 10),
  };
  assert.equal(statusOf(older, today).effective, "stale");
  assert.equal(matches(older, f, today, 7), false);
  assert.equal(statusOf(batches[1], today).effective, "closed");
  assert.equal(statusOf(batches[2], today).effective, "upcoming");
  assert.equal(statusOf(batches[3], today).effective, "stale");
  assert.equal(statusOf(batches[6], today).effective, "unverified");
});
test("全库都陈旧时默认视图降级为 stale，保证首屏非空", () => {
  const staleOnly = fixture();
  staleOnly.companies = staleOnly.companies.map((b) => ({
    ...b,
    sourceStatus: "open",
    deadline: null,
    verifiedAt: "2026-08-01",
  }));
  const filters = readFilters(new URLSearchParams(""), staleOnly, today);
  assert.equal(filters.status, "stale");
  const visible = staleOnly.companies.filter((b) =>
    matches(b, filters, today, staleOnly.meta.staleAfterDays),
  );
  assert.ok(visible.length > 0);
  assert.ok(visible.every((b) => statusOf(b, today).effective === "stale"));
});
test("当前可投与陈旧记录都没有时退回全部，不误报无机会", () => {
  const allClosed = fixture();
  allClosed.companies = allClosed.companies.map((b) => ({
    ...b,
    sourceStatus: "closed",
    deadline: null,
    verifiedAt: "2026-08-01",
  }));
  assert.equal(defaultStatus(joinBatches(allClosed), today, 7), "all");
});
test("待复核同时包含需要重新核验与信息待核验的记录", () => {
  const ids = batches
    .filter((b) => matches(b, { ...f, status: "pending" }, today, 7))
    .map((b) => b.id)
    .sort();
  assert.deepEqual(ids, ["test-stale", "test-unverified"]);
  assert.equal(
    matches(batches[3], { ...f, status: "active" }, today, 7),
    false,
    "待复核的记录不能算作当前可投",
  );
});
test("unknown deadline is not rolling; scheduled opening requires confirmation", () => {
  assert.equal(
    statusOf({ ...active, deadline: null }, today).calculated,
    "open",
  );
  assert.equal(
    statusOf({ ...active, deadline: null, sourceStatus: "rolling" }, today)
      .calculated,
    "rolling",
  );
  assert.equal(
    statusOf({ ...active, sourceStatus: "upcoming", startDate: today }, today)
      .effective,
    "unverified",
  );
});
test("future verification and invalid dates or unsafe portal fail closed", () => {
  for (const change of [
    { verifiedAt: "2026-09-12" },
    { deadline: "<b>bad</b>" },
    { applyUrl: "javascript:alert(1)" },
    { sources: [] },
  ])
    assert.equal(
      statusOf({ ...active, ...change }, today).effective,
      "unverified",
    );
  assert.equal(
    statusOf({ ...active, verifiedAt: "2026-09-04" }, today).effective,
    "active",
  );
  assert.equal(
    statusOf({ ...active, verifiedAt: "2026-09-03" }, today).effective,
    "stale",
  );
});
test("all filters survive URL roundtrip including all types, city, q, sort and status", () => {
  const filters = {
    ...f,
    edition: "all",
    season: "all",
    type: "all",
    city: "上海",
    group: "technology",
    industry: "software",
    nature: "private",
    conversion: "unknown",
    q: "研发 & 产品",
    sort: "updated",
    status: "all",
  };
  assert.deepEqual(readFilters(writeFilters(filters), data), filters);
  assert.equal(
    readFilters(new URLSearchParams("type=conversion"), data).conversion,
    "yes",
  );
  assert.equal(readFilters(new URLSearchParams("type=all"), data).type, "all");
  assert.equal(
    readFilters(new URLSearchParams("group=finance&industry=software"), data)
      .industry,
    "all",
  );
  assert.equal(
    readFilters(new URLSearchParams("edition=9999&sort=bad"), data).edition,
    "2027",
  );
});
test("unrestricted record applies to specific cohorts and conversion is independent of season", () => {
  assert.equal(
    matches(
      batches[4],
      { ...f, edition: "2028", type: "internship", conversion: "yes" },
      today,
      7,
    ),
    true,
  );
  assert.equal(matches(active, { ...f, edition: "2028" }, today, 7), false);
  assert.equal(matches(batches[4], { ...f, city: "深圳" }, today, 7), false);
});
test("calendar is derived from batches, preserves cohort and type filters, excludes unknown dates", () => {
  const events = calendarEvents(
    batches,
    { ...f, type: "internship" },
    today,
    7,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].batch.id, "test-conversion");
  assert.equal(events[0].kind, "开放");
  assert.equal(
    calendarEvents(batches, { ...f, q: "不存在" }, today, 7).length,
    0,
  );
  assert.ok(
    calendarEvents(batches, f, today, 7).some(
      (e) => e.batch.id === "test-upcoming",
    ),
  );
});
test("name sorting stable, missing deadlines last, input array unmodified", () => {
  const before = batches.map((b) => b.id);
  const sorted = sortBatches(batches, "deadline");
  assert.equal(sorted[0].id, "test-expired");
  assert.equal(sorted.at(-1).deadline, null);
  assert.deepEqual(
    batches.map((b) => b.id),
    before,
  );
});
