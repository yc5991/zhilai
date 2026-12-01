// 职来的 app.js 只在浏览器里作为模块加载，Node 侧的测试以前从不解析它，
// 于是「调用了一个没 import 的 lib 函数」（历史事故：exportPayload）能一路绿灯。
// 这里做两件事：①每个 import 到的符号都必须真的在对应 lib 里导出；
// ②lib 导出的名字若在 app.js 里被调用，就必须出现在 import 列表里。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appPath = path.join(here, "..", "app.js");
const source = await readFile(appPath, "utf8");

function parseImports(code) {
  const imports = [];
  const pattern = /import\s+(?:\{([\s\S]*?)\}|\*\s+as\s+(\w+))\s+from\s+["']([^"']+)["']/g;
  for (const match of code.matchAll(pattern)) {
    const specifier = match[3];
    if (!specifier.startsWith(".")) continue;
    const names = match[1]
      ? match[1].split(",").map((part) => part.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean)
      : [match[2]];
    imports.push({ specifier, names });
  }
  return imports;
}

const imports = parseImports(source);
const libModules = new Map();
for (const { specifier } of imports) {
  if (libModules.has(specifier)) continue;
  const url = pathToFileURL(path.resolve(path.dirname(appPath), specifier)).href;
  libModules.set(specifier, await import(url));
}

test("app.js 的每个具名 import 都能在对应模块里解析到实体", () => {
  for (const { specifier, names } of imports) {
    const mod = libModules.get(specifier);
    assert.ok(mod, `找不到模块 ${specifier}`);
    for (const name of names) {
      assert.ok(
        name in mod,
        `app.js 从 ${specifier} 导入了 ${name}，但该模块没有这个导出`,
      );
      assert.notEqual(mod[name], undefined, `${specifier} 的 ${name} 导出为 undefined`);
    }
  }
});

test("app.js 里用到的 lib 导出名必须先 import", () => {
  const imported = new Set(imports.flatMap((entry) => entry.names));
  const local = new Set();
  for (const match of source.matchAll(/(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) local.add(match[1]);
  for (const match of source.matchAll(/(?:^|\n)\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)) local.add(match[1]);
  for (const match of source.matchAll(/import\s+(?:\{([\s\S]*?)\}|\*\s+as\s+(\w+))\s+from/g)) {
    if (match[1]) for (const part of match[1].split(",")) local.add(part.trim().split(/\s+as\s+/).pop().trim());
    if (match[2]) local.add(match[2]);
  }

  const missing = [];
  for (const [specifier, mod] of libModules) {
    for (const name of Object.keys(mod)) {
      if (imported.has(name) || local.has(name)) continue;
      // 只要在代码里真的调用了这个名字，就必须 import 进来
      const used = new RegExp(`(^|[^.\\w$])${name.replace(/\$/g, "\\$")}\\s*[([]`, "m").test(source);
      if (used) missing.push(`${name}（来自 ${specifier}）`);
    }
  }
  assert.deepEqual(missing, [], `app.js 调用了未导入的符号：${missing.join("、")}`);
});
