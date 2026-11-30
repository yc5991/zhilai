import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./validate-data.mjs";
import { RUNTIME_FILES } from "./prepare-release.mjs";
import { fixture } from "../tests/fixture.mjs";
import { todayCN } from "../lib/domain.js";

const testMode = process.argv.includes("--fixture");
const portIndex = process.argv.indexOf("--port");
const port = portIndex >= 0 ? Number(process.argv[portIndex + 1]) : 8890;
const sample = testMode ? fixture(todayCN()) : null;
if (sample && process.argv.includes("--large")) {
  const base = sample.companies[0];
  for (let i = 0; i < 1000; i++)
    sample.companies.push({
      ...base,
      id: "scale-" + i,
      batchName: "规模测试样本 " + i,
    });
}
if (sample && process.argv.includes("--hostile")) {
  Object.assign(sample.companies[0], {
    batchName: "安全边界测试批次",
    verifiedAt: '<b id="date-injection">无效日期</b>',
    applyUrl: "javascript:alert(1)",
    notes: '<img id="note-injection" src=x onerror=alert(1)>',
  });
}
let failed = false;
const allowed = new Set(RUNTIME_FILES.filter((f) => f !== "_headers"));
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};
// 与 _headers 保持一致的 CSP：本地预览也走生产环境的脚本/样式限制，避免内联脚本问题只在线上暴露
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const retryTest = testMode && url.pathname.startsWith("/retry/");
      const name =
        decodeURIComponent(
          url.pathname.replace(retryTest ? /^\/retry\// : /^\//, ""),
        ) || "index.html";
      if (!allowed.has(name)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      if (retryTest && name === "data/meta.json" && !failed) {
        failed = true;
        res.writeHead(503);
        res.end("Intentional first-load test failure");
        return;
      }
      let bytes =
        sample && name.startsWith("data/")
          ? JSON.stringify(sample[path.basename(name, ".json")])
          : await readFile(path.join(ROOT, name));
      if (testMode && name === "index.html")
        bytes = bytes
          .toString()
          .replace(
            "<body>",
            '<body><p class="notice" role="note">隔离测试页面 · 所有企业与招聘信息均为虚构，禁止投递</p>',
          );
      res.writeHead(200, {
        "Content-Type": types[path.extname(name)],
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": CSP,
      });
      res.end(bytes);
    } catch {
      res.writeHead(500);
      res.end("Preview failed");
    }
  })
  .listen(port, "127.0.0.1", () =>
    console.log(
      "Local preview: http://127.0.0.1:" +
        port +
        "/" +
        (testMode ? " (fictional fixtures only)" : " (official empty data)"),
    ),
  );
