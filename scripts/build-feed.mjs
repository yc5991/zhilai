// 生成静态 Atom 订阅源 feed.xml。发布链路（prepare-release）会调用同一个函数。
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT, assertDataset } from "./validate-data.mjs";
import { joinBatches } from "../lib/domain.js";
import { buildAtomFeed } from "../lib/feed.js";

export async function buildFeed({ now = new Date(), today } = {}) {
  const data = await assertDataset();
  const batches = joinBatches(data);
  const xml = buildAtomFeed({ batches, meta: data.meta, now, today });
  const file = path.join(ROOT, "feed.xml");
  await writeFile(file, xml, "utf8");
  const entries = (xml.match(/<entry>/g) || []).length;
  return { file, entries, bytes: Buffer.byteLength(xml) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await buildFeed();
    console.log(
      "已生成 feed.xml：" + result.entries + " 条 entry，" + result.bytes + " 字节",
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
