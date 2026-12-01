import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { ROOT, DATA_FILES, assertDataset } from "./validate-data.mjs";
import { buildFeed } from "./build-feed.mjs";

export const RUNTIME_FILES = [
  "index.html",
  "styles.css",
  "app.js",
  "lib/domain.js",
  "lib/applications.js",
  "lib/ics.js",
  "feed.xml",
  // 安全规则由主站构建合并到发布目录根 _headers，发布包内不再单独携带
  ...DATA_FILES.map((name) => "data/" + name + ".json"),
  "data/notes.json",
];
export async function prepareRelease({ preview = false } = {}) {
  const data = await assertDataset({ publicRelease: !preview });
  // 订阅源随发布包一起生成，保证 feed 与本次数据同源
  await buildFeed();
  const contents = await Promise.all(
    RUNTIME_FILES.map(async (file) => [
      file,
      await readFile(path.join(ROOT, file)),
    ]),
  );
  const digest = createHash("sha256");
  for (const [file, bytes] of contents)
    digest.update(file + "\0").update(bytes);
  const hash = digest.digest("hex");
  const directory = path.join(
    ROOT,
    ".release",
    (preview ? "candidate-" : "public-") + hash.slice(0, 16),
  );
  const site = path.join(directory, "site");
  // Immutable candidates: never recursively delete or copy the workspace root.
  await mkdir(site, { recursive: true });
  const existing = await readdir(site, {
    recursive: true,
    withFileTypes: true,
  });
  const expected = new Set(RUNTIME_FILES);
  for (const entry of existing.filter((e) => e.isFile())) {
    const relative = path
      .relative(site, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join("/");
    if (!expected.has(relative))
      throw new Error("候选包包含非公开文件：" + relative);
  }
  for (const [file, bytes] of contents) {
    const dest = path.join(site, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, bytes);
  }
  // 备注文件是纯文本映射，做个轻量校验
  const notes = JSON.parse(
    await readFile(path.join(ROOT, "data/notes.json"), "utf8"),
  );
  for (const [id, text] of Object.entries(notes))
    if (typeof id !== "string" || typeof text !== "string")
      throw new Error("notes.json 结构异常：" + id);
  if (Object.keys(notes).length !== data.companies.length)
    throw new Error("notes.json 条数与招聘批次不一致");

  // Validate the copied bytes too, not just the source directory.
  await assertDataset({
    directory: path.join(site, "data"),
    publicRelease: !preview,
  });
  const manifest = {
    mode: preview ? "preview-only" : "public-ready",
    datasetVersion: data.meta.datasetVersion,
    batches: data.companies.length,
    sha256: hash,
    files: Object.fromEntries(
      contents.map(([file, bytes]) => [
        file,
        createHash("sha256").update(bytes).digest("hex"),
      ]),
    ),
  };
  await writeFile(
    path.join(directory, "release-manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  return { site, manifest };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    const result = await prepareRelease({
      preview: process.argv.includes("--preview"),
    });
    console.log("已准备本地候选包，未部署：" + result.site);
    console.log(
      "模式：" +
        result.manifest.mode +
        "；招聘批次：" +
        result.manifest.batches,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
