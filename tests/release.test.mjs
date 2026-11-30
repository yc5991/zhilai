import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { RUNTIME_FILES, prepareRelease } from "../scripts/prepare-release.mjs";
test("candidate is allowlisted and reproducible; no docs, fixtures, forum or dependencies", async () => {
  const a = await prepareRelease({ preview: true });
  const b = await prepareRelease({ preview: true });
  assert.equal(a.site, b.site);
  const entries = await readdir(a.site, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((e) => e.isFile())
    .map((e) =>
      path
        .relative(a.site, path.join(e.parentPath, e.name))
        .split(path.sep)
        .join("/"),
    )
    .sort();
  assert.deepEqual(files, [...RUNTIME_FILES].sort());
  for (const file of files) {
    const bytes = await readFile(path.join(a.site, file));
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      a.manifest.files[file],
    );
    assert.ok(!/fixture|node_modules|README|schema|tests|forum/.test(file));
  }
  const batches = JSON.parse(
    await readFile(path.join(a.site, "data/companies.json"), "utf8"),
  );
  assert.equal(batches.length, a.manifest.batches);
  assert.ok(batches.length > 0, "正式数据导入后候选包应包含招聘批次");
});
test("public preparation packages the reviewed dataset", async () => {
  const result = await prepareRelease();
  assert.equal(result.manifest.mode, "public-ready");
  assert.ok(result.manifest.batches > 0);
});
test("runtime never parses imported HTML", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|eval\(/.test(app));
  const binding = app.search(/\$\(["']retry["']\)\.addEventListener/);
  assert.ok(binding >= 0 && binding < app.lastIndexOf("loadData();"));
});
test("index.html stays compatible with the shipped CSP and packaged assets", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(
    !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html),
    "index.html 不应包含内联 script：_headers 的 script-src 'self' 会拦截",
  );
  assert.ok(
    !/\son[a-z]+\s*=/i.test(html),
    "index.html 不应包含内联事件处理器：CSP 不会执行",
  );
  const headers = await readFile(new URL("../_headers", import.meta.url), "utf8");
  assert.match(headers, /script-src 'self'/);
  const refs = [...html.matchAll(/(?:src|href)="\.\/([^"?#]+)"/g)].map(
    (match) => match[1],
  );
  assert.ok(refs.length > 0, "index.html 应引用本地资源");
  for (const ref of refs)
    assert.ok(RUNTIME_FILES.includes(ref), ref + " 未进入发布清单");
});
