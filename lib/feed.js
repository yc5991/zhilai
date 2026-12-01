// Atom 订阅源生成：给「最新核验的招聘批次」做一份静态 feed。
// 只依赖字符串，浏览器与 Node 共用；不引入任何依赖。

import { SEASONS, TYPES, STATUSES, validDate, statusOf, safeUrl, formatDate } from "./domain.js";

export const FEED_LIMIT = 50;

export function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&apos;";
    }
  });
}

// Atom 要求 RFC 3339；数据只有日期，按北京时间零点补齐
export function atomTimestamp(date, fallback = new Date()) {
  if (validDate(date)) return date + "T00:00:00+08:00";
  return fallback.toISOString();
}

export function entryTitle(batch) {
  return batch.company + " · " + batch.batchName;
}

export function entrySummary(batch, today, staleDays) {
  const status = statusOf(batch, today, staleDays).effective;
  const parts = [
    labelsOf(batch),
    batch.locations?.length ? batch.locations.join("、") : "城市未说明",
    validDate(batch.deadline) ? "截止 " + formatDate(batch.deadline) : "截止日期未说明",
    "状态：" + (STATUSES[status] ?? status),
    batch.positions?.length ? "方向：" + batch.positions.slice(0, 6).join("、") : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

function labelsOf(batch) {
  const season = SEASONS[batch.season] ?? batch.season;
  const type = TYPES[batch.employmentType] ?? batch.employmentType;
  return season + " · " + type;
}

/**
 * 生成 Atom XML。
 * @param {{batches:any[], meta:any, siteUrl?:string, feedUrl?:string, now?:Date, limit?:number, today?:string}} options
 */
export function buildAtomFeed({
  batches,
  meta = {},
  siteUrl = "https://copyorange.cn/career-come/",
  feedUrl = "https://copyorange.cn/career-come/feed.xml",
  now = new Date(),
  limit = FEED_LIMIT,
  today,
} = {}) {
  const day = today ?? now.toISOString().slice(0, 10);
  const staleDays = Number.isInteger(meta.staleAfterDays) ? meta.staleAfterDays : 7;
  // 订阅只关心还能投的批次；全库都已截止时降级保留最近核验的 20 条，避免订阅源空白
  const verified = [...(batches ?? [])].filter((batch) => validDate(batch.verifiedAt));
  const open = verified.filter(
    (batch) => statusOf(batch, day, staleDays).effective !== "closed",
  );
  const pool = open.length
    ? open
    : [...verified]
        .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt) || a.id.localeCompare(b.id))
        .slice(0, 20);
  const items = pool
    .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt) || a.id.localeCompare(b.id))
    .slice(0, limit);
  const updated = items[0]?.verifiedAt ?? meta.updatedAt ?? day;
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "  <title>" + escapeXml((meta.projectTitle || "职来") + " · 最新招聘批次") + "</title>",
    "  <subtitle>" + escapeXml("校招与实习批次的核验更新，带官方投递入口和截止日期") + "</subtitle>",
    "  <id>" + escapeXml(feedUrl) + "</id>",
    "  <link rel=\"self\" type=\"application/atom+xml\" href=\"" + escapeXml(feedUrl) + "\"/>",
    "  <link rel=\"alternate\" type=\"text/html\" href=\"" + escapeXml(siteUrl) + "\"/>",
    "  <updated>" + escapeXml(atomTimestamp(updated, now)) + "</updated>",
    "  <author><name>" + escapeXml("职来") + "</name><uri>" + escapeXml(siteUrl) + "</uri></author>",
    "  <generator uri=\"" + escapeXml(siteUrl) + "\">zhilai-feed</generator>",
    "  <icon>" + escapeXml(new URL("og-cover.png", siteUrl).href) + "</icon>",
  ];
  if (!items.length) {
    lines.push(
      "  <entry>",
      "    <id>" + escapeXml(feedUrl + "#empty") + "</id>",
      "    <title>暂无已核验批次</title>",
      "    <updated>" + escapeXml(atomTimestamp(day, now)) + "</updated>",
      "    <summary>当前没有通过核验的招聘批次，稍后再来。</summary>",
      "  </entry>",
    );
  }
  for (const batch of items) {
    const link = safeUrl(batch.applyUrl) || safeUrl(batch.announcementUrl) || siteUrl;
    lines.push(
      "  <entry>",
      "    <id>" + escapeXml(siteUrl + "b/" + batch.id) + "</id>",
      "    <title>" + escapeXml(entryTitle(batch)) + "</title>",
      "    <link rel=\"alternate\" href=\"" + escapeXml(link) + "\"/>",
      "    <updated>" + escapeXml(atomTimestamp(batch.verifiedAt, now)) + "</updated>",
      "    <published>" + escapeXml(atomTimestamp(batch.verifiedAt, now)) + "</published>",
      "    <summary>" + escapeXml(entrySummary(batch, day, staleDays)) + "</summary>",
      "    <category term=\"" + escapeXml(batch.season ?? "unknown") + "\"/>",
      "    <category term=\"" + escapeXml(batch.employmentType ?? "unknown") + "\"/>",
      "  </entry>",
    );
  }
  lines.push("</feed>");
  return lines.join("\n") + "\n";
}
