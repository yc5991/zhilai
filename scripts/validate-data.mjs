import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { validDate, safeUrl, todayCN } from "../lib/domain.js";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const DATA_FILES = [
  "meta",
  "groups",
  "industries",
  "organizations",
  "companies",
];
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv, { mode: "full" });
ajv.addFormat("date", { type: "string", validate: validDate });
ajv.addFormat("https-public", {
  type: "string",
  validate: (value) => Boolean(safeUrl(value)),
});
const readJson = async (file) =>
  JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
ajv.addSchema(await readJson(path.join(ROOT, "schema/company.schema.json")));
const validateShape = ajv.compile(
  await readJson(path.join(ROOT, "schema/dataset.schema.json")),
);

export async function readDataset(directory = path.join(ROOT, "data")) {
  return Object.fromEntries(
    await Promise.all(
      DATA_FILES.map(async (name) => [
        name,
        await readJson(path.join(directory, name + ".json")),
      ]),
    ),
  );
}
export function validateDataset(
  data,
  { today = todayCN(), publicRelease = false } = {},
) {
  if (!validateShape(data))
    return validateShape.errors.map(
      (e) => e.instancePath + " " + e.message + " " + JSON.stringify(e.params),
    );
  const errors = [];
  const check = (condition, message) => {
    if (!condition) errors.push(message);
  };
  const unique = (records, name) => {
    const seen = new Set();
    for (const record of records) {
      check(!seen.has(record.id), name + " ID 重复：" + record.id);
      seen.add(record.id);
    }
  };
  for (const name of DATA_FILES.slice(1)) unique(data[name], name);
  const groups = new Map(data.groups.map((g) => [g.id, g]));
  const industries = new Map(data.industries.map((i) => [i.id, i]));
  const orgs = new Map(data.organizations.map((o) => [o.id, o]));
  const noFuture = (date, context) =>
    check(!date || date <= today, context + " 不可晚于今天");
  check(
    data.meta.editions.includes(data.meta.defaultEdition),
    "默认届别必须在届别列表中",
  );
  noFuture(data.meta.updatedAt, "数据更新时间");
  for (const industry of data.industries) {
    check(groups.has(industry.groupId), industry.id + " 行业大类不存在");
    if (industry.outlook) {
      noFuture(industry.outlook.verifiedAt, industry.id + " 行业判断核验日期");
      for (const s of industry.outlook.sources)
        noFuture(s.publishedAt, industry.id + " 来源发布日期");
    }
  }
  for (const org of data.organizations) {
    check(groups.has(org.groupId), org.id + " 企业大类不存在");
    check(industries.has(org.industryId), org.id + " 企业行业不存在");
    check(
      industries.get(org.industryId)?.groupId === org.groupId,
      org.id + " 企业行业与大类不一致",
    );
  }
  for (const batch of data.companies) {
    check(orgs.has(batch.organizationId), batch.id + " 企业关联不存在");
    check(
      batch.editions.every(
        (e) => e === "unrestricted" || data.meta.editions.includes(e),
      ),
      batch.id + " 届别未配置",
    );
    check(
      !batch.editions.includes("unrestricted") || batch.editions.length === 1,
      batch.id + " 不限届别不能与具体年份并列",
    );
    check(
      !batch.startDate || !batch.deadline || batch.startDate <= batch.deadline,
      batch.id + " 截止日期早于开始日期",
    );
    check(
      batch.employmentType === "internship" || batch.conversion === "unknown",
      batch.id + " 转正属性仅用于实习",
    );
    noFuture(batch.verifiedAt, batch.id + " 核验日期");
    for (const s of batch.sources) {
      noFuture(s.publishedAt, batch.id + " 来源发布日期");
      check(
        !s.publishedAt ||
          !batch.verifiedAt ||
          s.publishedAt <= batch.verifiedAt,
        batch.id + " 核验不能早于来源发布",
      );
    }
    if (batch.sourceStatus !== "unverified") {
      check(Boolean(batch.verifiedAt), batch.id + " 已确认状态缺少核验日期");
      check(
        batch.sources.some((s) =>
          ["official-site", "official-account"].includes(s.sourceType),
        ),
        batch.id + " 已确认状态缺少官方来源",
      );
    }
    if (["open", "rolling"].includes(batch.sourceStatus))
      check(
        Boolean(safeUrl(batch.applyUrl)),
        batch.id + " 开放状态缺少有效投递入口",
      );
    if (data.meta.updatedAt && batch.verifiedAt)
      check(
        batch.verifiedAt <= data.meta.updatedAt,
        batch.id + " 核验日期晚于数据更新时间",
      );
  }
  if (data.companies.length)
    check(Boolean(data.meta.updatedAt), "非空清单需要数据更新时间");
  if (publicRelease) {
    check(
      !data.meta.frameworkOnly,
      "正式发布需关闭 frameworkOnly 并完成数据复核",
    );
    check(data.companies.length > 0, "正式发布不能是空清单");
    check(
      data.industries.length > 0 && data.organizations.length > 0,
      "正式发布缺少企业或行业",
    );
  }
  return errors;
}
export async function assertDataset(options = {}) {
  const data = await readDataset(options.directory);
  const errors = validateDataset(data, options);
  if (errors.length)
    throw new Error(
      "数据校验失败：\n" + errors.map((e) => "- " + e).join("\n"),
    );
  return data;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    const data = await assertDataset({
      publicRelease: process.argv.includes("--public"),
    });
    console.log(
      "数据校验通过：" +
        data.groups.length +
        " 个大类，" +
        data.industries.length +
        " 个行业，" +
        data.organizations.length +
        " 家企业，" +
        data.companies.length +
        " 条招聘批次",
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
