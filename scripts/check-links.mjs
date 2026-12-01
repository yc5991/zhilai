// 链接探活：并发有限、带超时与重试，只产出报告，不改原始数据。
// 用法：
//   node scripts/check-links.mjs                # 全量，报告写到 reports/
//   node scripts/check-links.mjs --limit 20     # 只查前 20 条（调试用）
//   node scripts/check-links.mjs --strict       # 有断链时退出码 1（默认 0）
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT, readDataset } from "./validate-data.mjs";
import { safeUrl } from "../lib/domain.js";

export const USER_AGENT =
  "zhilai-link-check/1.0 (+https://copyorange.cn/career-come/)";
const DEFAULTS = { concurrency: 6, timeout: 8000, retries: 1 };

function parseArgs(argv) {
  const opts = { ...DEFAULTS, limit: Infinity, strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--strict") opts.strict = true;
    else if (arg === "--limit") opts.limit = Number(argv[++i]) || Infinity;
    else if (arg === "--concurrency") opts.concurrency = Math.max(1, Number(argv[++i]) || DEFAULTS.concurrency);
    else if (arg === "--timeout") opts.timeout = Math.max(1000, Number(argv[++i]) || DEFAULTS.timeout);
    else if (arg === "--retries") opts.retries = Math.max(0, Number(argv[++i]) || 0);
  }
  return opts;
}

// 收集需要探活的链接，并按 URL 聚合引用它的批次，报告里能直接定位
export function collectLinks(data) {
  const map = new Map();
  const add = (url, batchId, role) => {
    const safe = safeUrl(url);
    if (!safe) return;
    if (!map.has(safe)) map.set(safe, { url: safe, roles: new Set(), batches: new Set() });
    const entry = map.get(safe);
    entry.roles.add(role);
    entry.batches.add(batchId);
  };
  for (const batch of data.companies ?? []) {
    add(batch.applyUrl, batch.id, "投递入口");
    add(batch.announcementUrl, batch.id, "招聘公告");
    for (const source of batch.sources ?? []) add(source.url, batch.id, "信息来源");
  }
  return [...map.values()]
    .map((entry) => ({
      url: entry.url,
      roles: [...entry.roles].sort(),
      batches: [...entry.batches].sort(),
    }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

async function probe(url, { timeout, retries }) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      // 先 HEAD，遇到 403/405/501 再退回 GET：不少招聘站点会拒绝 HEAD
      let method = "HEAD";
      let response = await fetch(url, {
        method,
        redirect: "follow",
        signal: controller.signal,
        headers: { "user-agent": USER_AGENT, accept: "text/html,*/*;q=0.8" },
      });
      if ([403, 405, 501].includes(response.status)) {
        method = "GET";
        response = await fetch(url, {
          method,
          redirect: "follow",
          signal: controller.signal,
          headers: { "user-agent": USER_AGENT, accept: "text/html,*/*;q=0.8" },
        });
      }
      const status = response.status;
      const location = response.headers.get("location") || null;
      // 直接丢弃响应体，别把整页下载完再扔（大页面会拖到超时被误判死链）
      try {
        await response.body?.cancel();
      } catch {
        /* 忽略释放失败 */
      }
      return {
        ok: status >= 200 && status < 400,
        status,
        location,
        method,
        error: null,
        attempts: attempt + 1,
      };
    } catch (error) {
      lastError = error?.name === "AbortError" ? "超时" : String(error?.message || error);
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: null, location: null, error: lastError, attempts: retries + 1 };
}

async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

export function classifyResult(row) {
  if (row.ok) return "ok";
  // 明确的死链：404/410，或压根没拿到响应（DNS 失败、超时、连接被拒）
  if ([404, 410].includes(row.status)) return "dead";
  if (!row.status) return "dead";
  // 反爬/WAF 常见拦截码：链接可能还活着，只是拒绝了自动化请求
  if ([403, 412, 429].includes(row.status)) return "waf";
  return "other";
}

export function summarize(results, { now = new Date(), total } = {}) {
  const rows = results.map((row) => ({ ...row, kind: classifyResult(row) }));
  return {
    generatedAt: now.toISOString(),
    total: total ?? results.length,
    checked: results.length,
    ok: rows.filter((row) => row.ok).length,
    broken: rows.filter((row) => !row.ok).length,
    dead: rows.filter((row) => row.kind === "dead").length,
    waf: rows.filter((row) => row.kind === "waf").length,
    other: rows.filter((row) => row.kind === "other").length,
    results: rows,
  };
}

function table(rows) {
  const lines = ["| URL | 状态 | 错误 | 关联批次 |", "|---|---|---|---|"];
  for (const row of rows) {
    lines.push(
      "| " +
        [row.url, row.status ?? "—", row.error ?? "—", row.batches.join(", ")]
          .map((cell) => String(cell).replace(/\|/g, "\\|"))
          .join(" | ") +
        " |",
    );
  }
  return lines;
}

export function toMarkdown(report) {
  const lines = [
    "# 链接健康报告",
    "",
    "- 生成时间：" + report.generatedAt,
    "- 检查链接：" + report.checked + " / " + report.total,
    "- 正常：" + report.ok,
    "- 确认死链：" + report.dead,
    "- 疑似反爬拦截：" + report.waf,
    ...(report.other ? ["- 其他异常：" + report.other] : []),
    "",
    "## 确认死链（需要更新批次或换入口）",
    "",
  ];
  const dead = report.results.filter((row) => row.kind === "dead");
  if (dead.length) lines.push(...table(dead));
  else lines.push("无。");
  lines.push("", "## 疑似反爬拦截（链接可能仍有效，人工打开确认）", "");
  const waf = report.results.filter((row) => row.kind === "waf");
  if (waf.length) lines.push(...table(waf));
  else lines.push("无。");
  const other = report.results.filter((row) => row.kind === "other");
  if (other.length) lines.push("", "## 其他异常（5xx 等，稍后重试）", "", ...table(other));
  lines.push("");
  return lines.join("\n");
}

export async function checkLinks({ limit = Infinity, concurrency = DEFAULTS.concurrency, timeout = DEFAULTS.timeout, retries = DEFAULTS.retries, strict = false, now = new Date(), directory } = {}) {
  const data = await readDataset(directory);
  const all = collectLinks(data);
  const targets = all.slice(0, limit);
  const results = await runPool(
    targets,
    async (link) => ({ ...link, ...(await probe(link.url, { timeout, retries })) }),
    concurrency,
  );
  const report = summarize(results, { now, total: all.length });
  const outDir = path.join(ROOT, "reports");
  await mkdir(outDir, { recursive: true });
  const jsonFile = path.join(outDir, "link-health.json");
  const mdFile = path.join(outDir, "link-health.md");
  await writeFile(jsonFile, JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(mdFile, toMarkdown(report), "utf8");
  if (strict && report.broken > 0) throw new Error("存在 " + report.broken + " 条异常链接");
  return { report, jsonFile, mdFile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const { report, jsonFile, mdFile } = await checkLinks(options);
    console.log(
      "链接巡检完成：" + report.checked + " 条，正常 " + report.ok + "，异常 " + report.broken,
    );
    console.log("报告：" + path.relative(ROOT, jsonFile) + " / " + path.relative(ROOT, mdFile));
    for (const row of report.results.filter((r) => !r.ok).slice(0, 10))
      console.log("  ✗ " + row.url + " → " + (row.status ?? row.error));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
