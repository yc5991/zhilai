import { test } from "node:test";
import assert from "node:assert/strict";
import {
  escapeIcsText,
  foldIcsLine,
  formatIcsDate,
  shiftDate,
  buildEvent,
  buildCalendar,
  formatStamp,
} from "../lib/ics.js";

const NOW = new Date("2026-12-01T00:00:00Z");

test("TEXT 转义：反斜杠、分号、逗号、换行", () => {
  assert.equal(escapeIcsText("a;b,c\\d"), "a\\;b\\,c\\\\d");
  assert.equal(escapeIcsText("第一行\n第二行"), "第一行\\n第二行");
  assert.equal(escapeIcsText("a\r\nb"), "a\\nb");
  assert.equal(escapeIcsText(null), "");
});

test("折行不超过 75 字节，续行以空格开头", () => {
  const line = "SUMMARY:" + "A".repeat(200);
  const folded = foldIcsLine(line);
  const lines = folded.split("\r\n");
  assert.ok(lines.length > 1);
  for (const part of lines) assert.ok(Buffer.byteLength(part, "utf8") <= 75, part.length);
  for (const part of lines.slice(1)) assert.equal(part[0], " ");
  // 还原后与原文一致
  assert.equal(lines[0] + lines.slice(1).map((l) => l.slice(1)).join(""), line);
});

test("中文折行不切断多字节字符", () => {
  const line = "DESCRIPTION:" + "招聘批次".repeat(40);
  const folded = foldIcsLine(line);
  for (const part of folded.split("\r\n")) {
    assert.ok(Buffer.byteLength(part, "utf8") <= 75);
    assert.ok(!part.includes("\uFFFD"));
  }
  const rebuilt = folded.split("\r\n").map((l, i) => (i === 0 ? l : l.slice(1))).join("");
  assert.equal(rebuilt, line);
});

test("日期格式与位移", () => {
  assert.equal(formatIcsDate("2027-01-05"), "20270105");
  assert.equal(shiftDate("2027-01-05", 1), "2027-01-06");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
  assert.throws(() => formatIcsDate("2027-1-5"), /无效日期/);
  assert.equal(formatStamp(NOW), "20261201T000000Z");
});

test("单个截止事件含 DTEND 次日与提前 3 天提醒", () => {
  const event = buildEvent(
    {
      id: "batch-1-deadline",
      date: "2027-01-05",
      summary: "示例企业 · 秋招 截止",
      description: "截止 2027/01/05；官方投递：https://example.com/apply",
      url: "https://example.com/apply",
    },
    NOW,
  );
  assert.match(event, /BEGIN:VEVENT/);
  assert.match(event, /UID:batch-1-deadline@copyorange\.cn/);
  assert.match(event, /DTSTAMP:20261201T000000Z/);
  assert.match(event, /DTSTART;VALUE=DATE:20270105/);
  assert.match(event, /DTEND;VALUE=DATE:20270106/);
  assert.match(event, /TRIGGER;RELATED=START:-P3D/);
  assert.match(event, /END:VEVENT/);
  assert.ok(event.split("\r\n").every((line) => Buffer.byteLength(line, "utf8") <= 75));
});

test("截止日期非法时拒绝生成", () => {
  assert.throws(() => buildEvent({ id: "x", date: "2027-13-40", summary: "x" }, NOW), /日期无效/);
});

test("日历整体结构、CRLF 与去重", () => {
  const ics = buildCalendar(
    [
      { id: "a", date: "2027-01-05", summary: "A 截止", alarmDays: 3 },
      { id: "a", date: "2027-01-06", summary: "重复 UID 应被跳过" },
      { id: "b", date: "2027-02-01", summary: "B 截止", alarmDays: 0 },
    ],
    { now: NOW },
  );
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.equal(ics.includes("VERSION:2.0"), true);
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 2);
  assert.equal((ics.match(/BEGIN:VALARM/g) ?? []).length, 1); // b 的 alarmDays=0 不生成提醒
  // 不允许裸 LF
  assert.equal(/(^|[^\r])\n/.test(ics), false);
});

test("空事件列表也产出合法日历", () => {
  const ics = buildCalendar([], { now: NOW });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.equal(ics.includes("BEGIN:VEVENT"), false);
});
