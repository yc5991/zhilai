// iCalendar（RFC 5545）导出：纯字符串生成，浏览器和 Node 都能用。
// 关键规范：TEXT 转义（\\ ; , 换行）、CRLF 行尾、每行不超过 75 字节并在折行处加前导空格。

const CRLF = "\r\n";
export const DEFAULT_PRODID = "-//zhilai//career-come//ZH";

function codePointBytes(codePoint) {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

function byteLength(text) {
  let total = 0;
  for (const ch of text) total += codePointBytes(ch.codePointAt(0));
  return total;
}

// RFC 5545 §3.3.11 TEXT：反斜杠先转义，再处理分号、逗号与换行
export function escapeIcsText(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

// 折行：按 UTF-8 字节数切分，不切断多字节字符；续行以一个空格开头
export function foldIcsLine(line) {
  const text = String(line ?? "");
  if (byteLength(text) <= 75) return text;
  const pieces = [];
  let current = "";
  let bytes = 0;
  for (const ch of text) {
    const size = codePointBytes(ch.codePointAt(0));
    // 续行开头的空格也占一个字节
    if (bytes + size > 75 && current) {
      pieces.push(current);
      current = " " + ch;
      bytes = 1 + size;
    } else {
      current += ch;
      bytes += size;
    }
  }
  if (current) pieces.push(current);
  return pieces.join(CRLF);
}

export function validIcsDate(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// 全天事件用 DATE 值类型：YYYYMMDD
export function formatIcsDate(value) {
  if (!validIcsDate(value)) throw new Error("无效日期：" + value);
  return value.slice(0, 10).replace(/-/g, "");
}

export function shiftDate(value, days) {
  const date = new Date(value + "T00:00:00Z");
  return new Date(date.getTime() + days * 86400000).toISOString().slice(0, 10);
}

// DTSTAMP 必须是 UTC 时间戳
export function formatStamp(now = new Date()) {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

const property = (name, value) => foldIcsLine(name + ":" + escapeIcsText(value));

/**
 * 生成单个截止事件。
 * @param {{id:string,date:string,summary:string,description?:string,url?:string,alarmDays?:number}} event
 */
export function buildEvent(event, now = new Date()) {
  const date = event.date;
  if (!validIcsDate(date)) throw new Error("事件日期无效：" + date);
  const alarmDays = Number.isInteger(event.alarmDays) ? event.alarmDays : 3;
  const lines = [
    "BEGIN:VEVENT",
    property("UID", String(event.id) + "@copyorange.cn"),
    "DTSTAMP:" + formatStamp(now),
    "DTSTART;VALUE=DATE:" + formatIcsDate(date),
    // 全天事件的 DTEND 是「次日」
    "DTEND;VALUE=DATE:" + formatIcsDate(shiftDate(date, 1)),
    property("SUMMARY", event.summary),
  ];
  if (event.description) lines.push(property("DESCRIPTION", event.description));
  if (event.url) lines.push(property("URL", event.url));
  if (alarmDays > 0) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      property("DESCRIPTION", event.summary),
      "TRIGGER;RELATED=START:-P" + alarmDays + "D",
      "END:VALARM",
    );
  }
  lines.push("END:VEVENT");
  return lines.join(CRLF);
}

/**
 * 生成完整日历。events 为空时也给一个合法空日历，方便前端统一处理。
 */
export function buildCalendar(events, { now = new Date(), prodId = DEFAULT_PRODID, calendarName = "职来 · 校招截止" } = {}) {
  const seen = new Set();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    property("PRODID", prodId),
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    property("X-WR-CALNAME", calendarName),
    "X-WR-TIMEZONE:Asia/Shanghai",
  ];
  for (const event of events ?? []) {
    // UID 冲突会让日历客户端合并事件，这里顺手去重
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    lines.push(buildEvent(event, now));
  }
  lines.push("END:VCALENDAR");
  return lines.join(CRLF) + CRLF;
}
