#!/usr/bin/env node
/**
 * 把子agent产出的调研结果（.research/agent-*.json）合并进 enrichment.json。
 * 只接受固定取值，避免脏数据进入站点。
 */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESEARCH = path.join(ROOT, ".research");
const TARGET = path.join(ROOT, "enrichment.json");
const EDUCATION = new Set(["本科起", "硕士起", "博士起", "大专起", "不限"]);
const clean = (v) => (typeof v === "string" ? v.trim() : "");

const enrichment = { urls: {}, cities: {}, education: {}, notes: {} };
try {
  Object.assign(enrichment, JSON.parse(await readFile(TARGET, "utf8")));
} catch (error) {
  // 读不懂旧文件就停止，绝不能把已有的人工补充数据覆盖成只剩本次调研结果
  if (error.code !== "ENOENT") {
    console.error("enrichment.json 无法解析，已停止合并：" + error.message);
    process.exitCode = 1;
    process.exit();
  }
}

const files = (await readdir(RESEARCH).catch(() => [])).filter(
  (f) => /^agent-.*\.json$/.test(f),
);
const stats = { urls: 0, cities: 0, education: 0, skipped: [] };
for (const file of files) {
  let data;
  try {
    data = JSON.parse(await readFile(path.join(RESEARCH, file), "utf8"));
  } catch {
    stats.skipped.push(file + "（无法解析）");
    continue;
  }
  for (const [id, url] of Object.entries(data.urls || {})) {
    const value = clean(url);
    if (!/^https:\/\/[^\s]+$/.test(value)) {
      stats.skipped.push(file + " " + id + " 链接不合法：" + value.slice(0, 60));
      continue;
    }
    enrichment.urls[id] = value;
    stats.urls++;
  }
  for (const [id, cities] of Object.entries(data.cities || {})) {
    const list = (Array.isArray(cities) ? cities : [cities]).map(clean).filter(Boolean);
    if (!list.length) {
      stats.skipped.push(file + " " + id + " 城市为空");
      continue;
    }
    enrichment.cities[id] = [...new Set(list)];
    stats.cities++;
  }
  for (const [id, value] of Object.entries(data.education || {})) {
    const text = clean(value);
    if (!EDUCATION.has(text)) {
      stats.skipped.push(file + " " + id + " 学历取值异常：" + text.slice(0, 20));
      continue;
    }
    enrichment.education[id] = text;
    stats.education++;
  }
  for (const [id, note] of Object.entries(data.evidence || {})) {
    const value = clean(note);
    if (value) enrichment.notes[id] = value;
  }
}
await writeFile(TARGET, JSON.stringify(enrichment, null, 2) + "\n", "utf8");
console.log(
  "合并 " + files.length + " 个文件：城市 " + stats.cities + "、链接 " + stats.urls + "、学历 " + stats.education,
);
if (stats.skipped.length) {
  console.log("跳过 " + stats.skipped.length + " 项：");
  for (const item of stats.skipped.slice(0, 15)) console.log(" - " + item);
}
