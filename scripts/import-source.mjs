#!/usr/bin/env node
/**
 * 把研究稿里的 JSON 片段导入为站点的正式数据文件。
 *
 * 用法：
 *   node scripts/import-source.mjs --source "<研究稿目录>" [--out data] [--dry]
 *
 * 研究稿约定：目录下每个 .txt 含一个或多个 JSON 数组，元素字段为
 * id / name / clanId / industryId / boom / priority / positions / majors /
 * salaryMin / salaryMax / applyUrl / startDate / deadline / notes / verifiedAt
 *
 * 转换规则（不编造缺失信息）：
 * - 只保留能解析出完整日期的开始与截止时间，其余原文写进 startText / deadlineText
 * - 工作城市从备注中的 base / 工作地描述里提取，提不到就留空，界面显示“城市未说明”
 * - 来源取官方投递入口，核验日期沿用研究稿
 * - 同一家企业出现在多个族群时合并：分类沿用首次出现的族群，内容取更新的一版
 */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { validateDataset } from "./validate-data.mjs";
import { todayCN } from "../lib/domain.js";

// 联网补充数据：enrichment.json 可随时追加，不用改脚本
const ENRICH_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "enrichment.json",
);
let ENRICH = { urls: {}, cities: {}, education: {}, notes: {}, batches: {} };
try {
  ENRICH = { ...ENRICH, ...JSON.parse(await readFile(ENRICH_FILE, "utf8")) };
} catch {}

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const i = args.indexOf(name);
  return i > -1 && args[i + 1] ? args[i + 1] : fallback;
};
const SOURCE = readArg("--source", "");
const OUT = readArg("--out", "data");
const DRY = args.includes("--dry");
if (!SOURCE) {
  console.error("请用 --source 指定研究稿目录");
  process.exitCode = 1;
  process.exit();
}

const CLAN_GROUPS = {
  tech: "technology",
  "tech-internet": "technology",
  manufacturing: "manufacturing",
  "highend-mfg": "manufacturing",
  "auto-mobility": "manufacturing",
  "energy-chemical": "energy",
  "energy-chem": "energy",
  "finance-commerce": "finance",
  "finance-trade": "finance",
  "consumer-pharma": "consumer",
  healthcare: "consumer",
  "consumer-retail": "consumer",
  "public-media": "public",
  "public-service": "public",
  "defense-aerospace": "manufacturing",
  infrastructure: "infrastructure",
};
const GROUPS = [
  { id: "technology", name: "科技互联网", description: "互联网平台、人工智能、软件服务、半导体、通信电子与游戏内容" },
  { id: "manufacturing", name: "制造与硬科技", description: "新能源汽车、机器人、智能驾驶、锂电储能、光伏风电、装备与军工航天" },
  { id: "energy", name: "能源化工与资源", description: "石油煤炭天然气、化工新材料、矿业冶金、电力公用事业与环保" },
  { id: "finance", name: "金融商贸物流", description: "银行、证券基金、保险信托、商贸物流与跨境电商" },
  { id: "consumer", name: "消费医药与农业", description: "快消零售、医药生物、食品饮料乳业与农业种业" },
  { id: "public", name: "公共服务与文化传媒", description: "铁路航空机场、文旅酒店、传媒内容与教育培训" },
  { id: "infrastructure", name: "基建与地产", description: "建筑设计、房地产开发、物业服务与基础设施施工" },
];
const INDUSTRY_GROUP = {
  "logistics-express": "finance",
  "gaming-creative": "technology",
  environmental: "energy",
  "agriculture-seed": "consumer",
};
const PRIORITIES = new Set(["sprint", "match", "backup", "unknown"]);
const URL_OVERRIDES = {
  cxmt: "https://www.cxmt.com/join.html",
  chinatelecom: "https://www.chinatelecom.com.cn/zp/",
  peoplesdaily: "https://hr.peopledaily.com.cn",
  spacepioneer: "https://www.spacepioneer.cc/works",
  aisheng: "https://xaasn.zhiye.com",
  huayi: "https://www.huayijingji.cn",
  "nr-electric": "https://www.nrec.com",
  "sac-nanzi": "https://www.sac-china.com",
  jasolar: "https://www.jasolar.com",
  "cnmc-construction": "https://www.ccmcgc.com",
  cicc: "https://cicc.zhiye.com",
  "gf-securities": "https://job.gf.com.cn",
  "ccb-fintech": "https://job.ccb.com",
  "sse-tech": "https://www.ssetech.com.cn",
  "pccpa-bdo": "https://www.pccpa.cn",
  wuxixdc: "https://www.wuxixdc.com",
  aier: "https://zhaopin.aierchina.com",
  "sams-walmart": "https://www.walmart.cn",
  haidilao: "https://www.haidilao.com",
  changan: "https://changan.zhiye.com/campus",
  faw: "https://fawgroup.zhiye.com",
  dongfeng: "https://dfmc.zhiye.com",
  gac: "https://xyzp.51job.com/gacgroup2027",
  nio: "https://www.nio.com/careers",
  "li-auto": "https://jobs.lixiang.com",
  seres: "https://www.seres.cn",
  catl: "https://talent.catl.com",
  momenta: "https://momenta.ai/careers",
  "desay-sv": "https://www.desaysv.com",
  uaes: "https://campus.51job.com/uaes2027",
};
// 只有官网首页、没有确认到投递入口的企业：留空入口，标为待核验
const NO_PORTAL_IDS = new Set();
// 联网核查（2026-09-11）：研究稿没写工作城市的企业，来自官方招聘公告或就业网转载
const CITY_OVERRIDES = {
  bytedance: ["北京", "上海", "深圳", "杭州"],
  alibaba: ["北京", "杭州", "上海", "广州", "深圳"],
  tencent: ["深圳", "北京", "上海", "成都", "广州", "杭州"],
  "tencent-ieg": ["深圳", "北京", "上海", "成都"],
  baidu: ["北京", "上海", "深圳", "南京"],
  meituan: ["北京", "上海", "深圳", "成都", "广州", "香港"],
  jd: ["北京", "上海", "成都", "深圳"],
  pdd: ["上海"],
  "netease-internet": ["杭州", "广州", "北京"],
  didi: ["北京", "上海", "广州", "杭州", "深圳", "成都"],
  "kingsoft-office": ["北京", "珠海", "武汉", "广州", "合肥"],
  sohu: ["北京", "上海", "武汉"],
  stepfun: ["上海", "北京"],
  iflytek: ["合肥", "北京", "上海", "广州", "南京", "武汉", "西安", "成都", "苏州", "长沙"],
  kunlunwanwei: ["北京"],
  smic: ["上海", "北京", "天津"],
  naura: ["北京", "深圳", "广州"],
  amec: ["上海", "南昌"],
  montage: ["上海", "昆山", "西安", "南京"],
  cambricon: ["北京", "上海", "深圳", "合肥", "西安", "南京"],
  huawei: ["深圳", "南京", "上海", "杭州", "成都", "东莞"],
  dahua: ["杭州", "全国"],
  lilith: ["上海"],
  papergames: ["上海"],
  "37games": ["广州", "上海", "北京"],
  neusoft: ["沈阳", "大连", "北京", "上海", "武汉", "南京", "成都", "西安"],
  "byd-auto": ["深圳", "西安", "惠州", "合肥", "上海", "郑州"],
  xpeng: ["广州", "上海", "北京"],
  geely: ["全国"],
  changan: ["重庆", "北京", "全国"],
  yinwang: ["深圳", "上海"],
  zoomlion: ["长沙", "成都", "广州"],
  xcmg: ["徐州", "成都", "沈阳", "南京", "武汉", "西安", "广州", "乌鲁木齐"],
  casic: ["全国"],
  avic: ["全国"],
  csg: ["广州", "南宁", "昆明", "贵阳", "海口"],
  cecep: ["全国"],
  chinlife: ["全国"],
  xdf: ["全国"],
  spacepioneer: ["北京", "上海", "西安", "郑州", "苏州"],
  "nr-electric": ["南京"],
  "sac-nanzi": ["南京"],
};
const EDUCATION_OVERRIDES = {
  montage: "硕士及以上",
  spacepioneer: "硕士及以上",
};
// 同一家企业在不同研究稿里用了不同 id：合并到已发布数据的 id，避免重复条目
const ID_ALIASES = {
  "byd-auto": "byd",
  desaysv: "desay-sv",
  horizon: "horizon-robotics",
  "jd-logistics": "jd",
  lixiang: "li-auto",
  "eve-energy": "eve",
  "china-eastern": "ceair",
  "air-china": "airchina",
  "china-southern": "csair",
  chinlife: "china-life",
  "zoomlion-robot": "zoomlion",
};
const idsOf = (record) => [record?.id, ...(record?.__ids || [])].filter(Boolean);
const lookup = (record, map) => {
  if (!map) return undefined;
  for (const id of idsOf(record)) if (map[id]) return map[id];
  return undefined;
};
const hasId = (record, set) => idsOf(record).some((id) => set.has(id));

const SOE_IDS = new Set([
  "cnpc", "sinopec", "cnooc", "pipechina", "chnenergy", "chinacoal", "sgcc", "csg",
  "cecep", "bewg", "chinalco", "minmetals", "baowu", "jxcc", "crrc", "china-railway",
  "ceair", "csair", "airchina", "cah", "comac", "casic", "spacechina", "avic", "aecc",
  "norinco", "cosco", "icbc", "ccb", "abchina", "boc", "chinaunicom", "chinamobile",
  "chinatelecom", "citic-trust", "chinalife", "chinaminmetals",
]);
const CITY_WORDS = [
  "北京", "上海", "广州", "深圳", "杭州", "南京", "苏州", "武汉", "成都", "西安", "重庆",
  "天津", "长沙", "合肥", "郑州", "济南", "青岛", "大连", "沈阳", "哈尔滨", "长春",
  "福州", "厦门", "南昌", "昆明", "贵阳", "南宁", "海口", "兰州", "西宁", "银川",
  "乌鲁木齐", "呼和浩特", "石家庄", "太原", "无锡", "宁波", "佛山", "东莞", "珠海",
  "中山", "惠州", "嘉兴", "常州", "南通", "徐州", "温州", "绍兴", "台州", "金华",
  "泉州", "烟台", "潍坊", "唐山", "保定", "廊坊", "洛阳", "襄阳", "宜昌", "株洲",
  "江门", "汕头", "桂林", "柳州", "绵阳", "德阳", "宜宾", "咸阳", "宝鸡", "淄博",
  "威海", "临沂", "芜湖", "马鞍山", "盐城", "扬州", "镇江", "泰州", "淮安",
  "连云港", "湖州", "舟山", "香港", "澳门", "海外",
];

function extractArrays(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "[") continue;
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === "[" || ch === "{") depth++;
      else if (ch === "]" || ch === "}") { depth--; if (depth === 0) { end = j; break; } }
    }
    if (end > -1) { out.push({ raw: text.slice(i, end + 1), start: i }); i = end; }
  }
  return out;
}
// 取数组之前最近的一个“行业 N｜名称”标题
function headingBefore(headings, position) {
  let found = "";
  for (const heading of headings) if (heading.pos < position) found = heading.name;
  return found;
}
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
function cleanUrl(record, raw) {
  const enriched = lookup(record, ENRICH.urls);
  if (enriched) return enriched;
  const override = idsOf(record)
    .map((candidate) => URL_OVERRIDES[candidate])
    .find(Boolean);
  if (override) return override;
  const value = String(raw || "").trim().split(/\s+/)[0];
  if (!value) return null;
  if (value.startsWith("http://")) return null;
  return value.startsWith("https://") ? value : null;
}
function locationsFrom(notes) {
  const found = [];
  const match = /(base|工作地|工作城市|城市)[：:\s]{0,3}([^；。;!?！？]{0,48})/i.exec(notes || "");
  if (!match) return found;
  const window = match[2];
  if (/全国/.test(window)) found.push("全国");
  for (const city of CITY_WORDS) if (window.includes(city) && !found.includes(city)) found.push(city);
  return found.slice(0, 6);
}
function natureOf(record, notes) {
  if (hasId(record, SOE_IDS)) return "state";
  if (/央企|国资委|国有|国企|国资/.test(notes)) return "state";
  if (/外资|合资|外商/.test(notes)) return "foreign";
  if (/民营/.test(notes)) return "private";
  return "unknown";
}
function editionsOf(notes) {
  const editions = ["2027"];
  if (/2026届未就业|26届未就业|2026届\+|覆盖26届|两届毕业生|2026届择业期|接受2025-2026届|2026届可放宽|博士及海外2026|2026\.1\.1-2027\.12\.31/.test(notes))
    editions.unshift("2026");
  return editions;
}
function applicationLimitOf(notes) {
  const match = /每人[^。；！？!]{0,26}/.exec(notes || "");
  if (!match) return null;
  const value = match[0].split(/）、|）。|，|\s{2,}/)[0].replace(/[、,，]\s*$/, "").trim();
  return value || null;
}
function normalizeEducation(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/博士/.test(text)) return "博士起";
  if (/硕士/.test(text)) return "硕士起";
  if (/大专|高职/.test(text)) return "大专起";
  if (/不限/.test(text)) return "不限";
  if (/本科/.test(text)) return "本科起";
  return text;
}
function educationOf(record) {
  const fromEnrich = lookup(record, ENRICH.education);
  if (fromEnrich) return normalizeEducation(fromEnrich);
  const fromOverride = lookup(record, EDUCATION_OVERRIDES);
  if (fromOverride) return normalizeEducation(fromOverride);
  return normalizeEducation(record.education ?? record["学历"]);
}
function priorityOf(value) {
  return PRIORITIES.has(value) ? value : "unknown";
}

// ---- 1. 读取研究稿 ----
const files = (await readdir(SOURCE)).filter((f) => f.endsWith(".txt")).sort();
const rawRecords = [];
const industryMeta = new Map();
for (const file of files) {
  const text = await readFile(path.join(SOURCE, file), "utf8");
  const headings = [...text.matchAll(/行业\s*\d+\s*[｜|]\s*([^\n（(]+)/g)].map((m) => ({
    pos: m.index,
    name: m[1].trim(),
  }));
  for (const { raw, start } of extractArrays(text).filter((a) => a.raw.includes('"name"'))) {
    let parsed;
    try { parsed = JSON.parse(raw); } catch { continue; }
    if (!Array.isArray(parsed)) continue;
    const list = parsed.filter((r) => r && typeof r === "object" && r.name && r.id);
    if (!list.length) continue;
    const heading = headingBefore(headings, start);
    for (const record of list) {
      rawRecords.push({ ...record, __file: file, __heading: heading });
      if (!industryMeta.has(record.industryId))
        industryMeta.set(record.industryId, {
          id: record.industryId,
          heading,
          firstCompany: record.name,
          clanId: record.clanId,
        });
    }
  }
}
const headingCount = new Map();
for (const meta of industryMeta.values())
  headingCount.set(meta.heading, (headingCount.get(meta.heading) || 0) + 1);
const industryOrder = [...industryMeta.values()].map((meta) => {
  const shortName = String(meta.firstCompany).replace(/[（(][^）)]*[）)]/g, "").trim();
  const base = meta.heading || meta.id;
  return {
    id: meta.id,
    name: headingCount.get(meta.heading) > 1 && shortName ? base + "·" + shortName : base,
    heading: meta.heading,
    clanId: meta.clanId,
    groupId: null,
  };
});
if (!rawRecords.length) {
  console.error("研究稿里没有解析到记录");
  process.exitCode = 1;
  process.exit();
}

// ---- 2. 行业与族群 ----
for (const industry of industryOrder) {
  industry.groupId =
    INDUSTRY_GROUP[industry.id] || CLAN_GROUPS[industry.clanId] || "technology";
  if (!INDUSTRY_GROUP[industry.id] && !CLAN_GROUPS[industry.clanId])
    console.warn("未知族群：" + industry.clanId + "（" + industry.id + "）");
}
function topN(values, size) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, size)
    .map(([value]) => value);
}
const stripNote = (value) => String(value).replace(/[（(][^）)]*[）)]/g, "").trim();
// 用该行业企业数据说明岗位、城市与启动月份，内容全部来自研究稿
function describeIndustry(name, list) {
  const parts = [name + "：" + list.length + " 家企业"];
  const positions = topN(
    list.flatMap((r) => (r.positions || []).map(stripNote)).filter(Boolean),
    3,
  );
  if (positions.length) parts.push("岗位以 " + positions.join("、") + " 为主");
  const cities = topN(
    list.flatMap(
      (r) =>
        lookup(r, ENRICH.cities) ||
        lookup(r, CITY_OVERRIDES) ||
        locationsFrom(String(r.notes || "")),
    ),
    3,
  );
  if (cities.length) parts.push("城市集中在 " + cities.join("、"));
  const months = topN(
    list.map((r) =>
      isDate(r.startDate) ? Number(r.startDate.slice(5, 7)) + " 月" : null,
    ).filter(Boolean),
    2,
  );
  if (months.length) parts.push("网申启动集中在 " + months.join("、"));
  return parts.join("，") + "。";
}
const industryRecords = new Map();
for (const record of rawRecords) {
  if (!industryRecords.has(record.industryId)) industryRecords.set(record.industryId, []);
  industryRecords.get(record.industryId).push(record);
}
const industries = industryOrder.map((industry) => ({
  id: industry.id,
  groupId: industry.groupId,
  name: industry.name,
  description: describeIndustry(industry.name, industryRecords.get(industry.id) || []),
}));

// ---- 3. 合并重复企业 ----
const rank = (record) => [isDate(record.verifiedAt) ? record.verifiedAt : "0000-00-00", String(record.notes || "").length];
const byId = new Map();
for (const record of rawRecords) {
  const key = ID_ALIASES[record.id] || record.id;
  if (!byId.has(key)) byId.set(key, []);
  byId.get(key).push(record);
}
const merged = [];
const conflicts = [];
for (const [id, list] of byId) {
  const first = list[0];
  const sorted = [...list].sort((a, b) => {
    const [ad, al] = rank(a), [bd, bl] = rank(b);
    return ad === bd ? bl - al : (ad < bd ? 1 : -1);
  });
  const primary = { ...sorted[0] };
  primary.id = id;
  primary.__ids = [...new Set(list.map((r) => r.id))];
  if (list.length > 1) conflicts.push(id + " × " + list.length + "（" + list.map((r) => r.__file).join("、") + "）");
  const useful = (key, value) =>
    key === "applyUrl" ? /^https:\/\//.test(String(value || "")) : Boolean(value);
  for (const other of sorted.slice(1)) {
    for (const key of ["applyUrl", "startDate", "deadline", "notes", "salaryMin", "salaryMax", "positions", "majors"])
      if (!useful(key, primary[key]) && useful(key, other[key])) primary[key] = other[key];
  }
  // 企业分类与名称沿用首次出现的族群，内容取更新的一版
  primary.__clanId = first.clanId;
  primary.__industryId = first.industryId;
  primary.__name = first.name;
  merged.push(primary);
}

// ---- 4. 生成组织与批次 ----
const industryGroup = new Map(industries.map((i) => [i.id, i.groupId]));
const organizations = [];
const companies = [];
for (const record of merged) {
  // 企业大类跟随行业归属，避免同一行业出现在两个族群时分类冲突
  const industryId = record.__industryId;
  const groupId = industryGroup.get(industryId) || CLAN_GROUPS[record.__clanId];
  const applyUrl = cleanUrl(record, record.applyUrl);
  const notes = clean(record.notes) || "研究稿未提供更多说明";
  const portal = hasId(record, NO_PORTAL_IDS) ? null : applyUrl;
  const sources = applyUrl
    ? [
        {
          title: portal ? "官方招聘入口" : "企业官网",
          url: applyUrl,
          sourceType: "official-site",
          publishedAt: null,
        },
      ]
    : [];
  // 研究稿里只有“校招官网”这类描述、拿不到可打开链接的企业，标为待核验
  const noLink = !applyUrl;
  organizations.push({
    id: record.id,
    name: String(record.__name || record.name).trim(),
    groupId,
    industryId,
    nature: natureOf(record, notes),
  });
  const status =
    noLink || hasId(record, NO_PORTAL_IDS)
      ? "unverified"
      : /滚动|招满即止|招满即下架|全年开放投递/.test(notes)
        ? "rolling"
        : "open";
  const batch = {
    id: record.id + "-2027-autumn",
    organizationId: record.id,
    batchName: "2027 届秋季校园招聘",
    season: "autumn",
    employmentType: "graduate",
    conversion: "unknown",
    editions: editionsOf(notes),
    positions: (record.positions || []).map((p) => String(p).trim()).filter(Boolean),
    locations:
      lookup(record, ENRICH.cities) || lookup(record, CITY_OVERRIDES) || locationsFrom(notes),
    majors: (record.majors || []).map((m) => String(m).trim()).filter(Boolean),
    education: educationOf(record),
    graduationWindow: null,
    applyUrl: portal,
    announcementUrl: null,
    startDate: isDate(record.startDate) ? record.startDate : null,
    startText: isDate(record.startDate) ? null : clean(record.startDate),
    deadline: isDate(record.deadline) ? record.deadline : null,
    deadlineText: isDate(record.deadline) ? null : clean(record.deadline),
    sourceStatus: sources ? status : "unverified",
    process: null,
    applicationLimit: applicationLimitOf(notes),
    notes,
    sources,
    verifiedAt: isDate(record.verifiedAt) ? record.verifiedAt : null,
    salaryBand:
      Number.isFinite(record.salaryMin) && Number.isFinite(record.salaryMax)
        ? record.salaryMin + "-" + record.salaryMax + " 万/年（参考）"
        : null,
    priority: priorityOf(record.priority),
    boom: Number.isInteger(record.boom) ? record.boom : null,
  };
  // 每日复核结果：enrichment.json 的 batches 段可按企业覆盖以下字段
  const override = ENRICH.batches?.[record.id];
  if (override && typeof override === "object") {
    for (const key of [
      "sourceStatus",
      "verifiedAt",
      "startDate",
      "startText",
      "deadline",
      "deadlineText",
      "notes",
      "salaryBand",
      "education",
      "applicationLimit",
      "process",
      "announcementUrl",
      "locations",
      "positions",
    ]) {
      if (override[key] === undefined) continue;
      batch[key] =
        key === "locations" && !Array.isArray(override[key])
          ? [override[key]]
          : override[key];
    }
  }
  // notesAppend 放在所有覆盖之后，保证不会又被 notes 覆盖掉
  if (override && typeof override.notesAppend === "string" && override.notesAppend.trim())
    batch.notes = (batch.notes ? batch.notes + "　" : "") + override.notesAppend.trim();
  companies.push(batch);
}

// 数据更新时间取今天；若素材里核验日期更晚（例如今天刚复核），以更晚的为准
const TODAY = todayCN();
const LATEST_VERIFIED = companies
  .map((b) => b.verifiedAt)
  .filter((v) => typeof v === "string")
  .sort()
  .pop();

// ---- 5. 校验 ----
const dataset = {
  meta: {
    projectTitle: "职来",
    datasetVersion: "0.3.0",
    frameworkOnly: false,
    defaultEdition: "2027",
    defaultSeason: "autumn",
    editions: ["2026", "2027", "2028"],
    staleAfterDays: 7,
    updatedAt: LATEST_VERIFIED && LATEST_VERIFIED > TODAY ? LATEST_VERIFIED : TODAY,
  },
  groups: GROUPS,
  industries,
  organizations,
  companies,
};
const errors = validateDataset(dataset, { today: TODAY, publicRelease: true });
console.log("记录 " + rawRecords.length + " 条，合并后企业 " + companies.length + " 家，行业 " + industries.length + " 个");
console.log("合并重复：" + (conflicts.length ? conflicts.join("；") : "无"));
console.log("校验结果：" + (errors.length ? errors.length + " 个问题" : "通过"));
for (const error of errors.slice(0, 40)) console.log(" - " + error);
if (errors.length) { process.exitCode = 1; process.exit(); }
if (DRY) { console.log("（--dry 只检查，不写文件）"); process.exit(); }
// 长备注体积大且只有详情弹窗用得到，拆到单独文件按需加载
const notes = {};
for (const batch of dataset.companies) {
  notes[batch.id] = batch.notes || "";
  delete batch.notes;
}
for (const [name, value] of Object.entries(dataset))
  await writeFile(path.join(OUT, name + ".json"), JSON.stringify(value, null, 2) + "\n", "utf8");
await writeFile(path.join(OUT, "notes.json"), JSON.stringify(notes) + "\n", "utf8");
console.log(
  "已写入 " + OUT + "/ 下的 meta、groups、industries、organizations、companies、notes",
);
