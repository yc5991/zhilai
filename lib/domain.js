export const SEASONS = {
  autumn: "秋招",
  spring: "春招",
  "year-round": "滚动",
};
export const TYPES = { graduate: "校招全职", internship: "实习" };
export const CONVERSIONS = { yes: "可转正", no: "不可转正", unknown: "未说明" };
export const NATURES = {
  private: "民营企业",
  state: "国有企业",
  foreign: "外资 / 合资",
  public: "公共机构",
  other: "其他",
  unknown: "未说明",
};
export const STATUSES = {
  live: "可投 / 近期核验",
  active: "当前可投",
  pending: "待复核资料",
  upcoming: "尚未开放",
  closed: "已截止 / 关闭",
  stale: "需要重新核验",
  unverified: "信息待核验",
};
// 默认视图除当前可投外，也接受最近 14 天内核验过的陈旧记录，避免数据停更后首屏为空。
export const RECENT_STALE_DAYS = 14;
export const SOURCE_STATUSES = {
  open: "已开放",
  upcoming: "即将开始",
  rolling: "滚动招聘",
  closed: "已关闭",
  unverified: "未确认",
};
export const SOURCE_TYPES = {
  "official-site": "企业官网",
  "official-account": "官方公众号",
  aggregator: "信息平台",
  manual: "人工线索",
};
export const PRIORITIES = {
  sprint: "冲刺",
  match: "匹配",
  backup: "保底",
  unknown: "未标注",
};
export const SORTS = {
  deadline: "截止时间最近",
  updated: "最近核验",
  name: "企业名称",
};

// Date-only records use China calendar days, independent of the viewer's timezone.
export function todayCN(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}
export function validDate(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
export function formatDate(value) {
  return validDate(value) ? value.split("-").join("/") : "未说明";
}
export function safeUrl(value) {
  if (
    typeof value !== "string" ||
    !/^https:\/\/[a-z0-9]/i.test(value) ||
    /[\s<>"'\\]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !url.hostname.includes(".") ||
      url.hostname.endsWith(".") ||
      !/^[a-z0-9.-]+$/i.test(url.hostname)
    )
      return null;
    if (
      url.hostname === "localhost" ||
      url.hostname.endsWith(".localhost") ||
      url.hostname.endsWith(".local") ||
      /^\d+(\.\d+){3}$/.test(url.hostname)
    )
      return null;
    if (
      !url.hostname
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
export function statusOf(batch, today = todayCN(), staleDays = 7) {
  let calculated = batch.sourceStatus;
  const hasOfficial = batch.sources?.some(
    (s) =>
      ["official-site", "official-account"].includes(s.sourceType) &&
      safeUrl(s.url),
  );
  const datesValid = [batch.startDate, batch.deadline].every(
    (d) => d == null || validDate(d),
  );
  const portalValid =
    !["open", "rolling"].includes(batch.sourceStatus) ||
    Boolean(safeUrl(batch.applyUrl));
  const verified =
    datesValid &&
    portalValid &&
    validDate(batch.verifiedAt) &&
    batch.verifiedAt <= today &&
    hasOfficial &&
    batch.sourceStatus !== "unverified";
  const age = verified
    ? (Date.parse(today) - Date.parse(batch.verifiedAt)) / 86400000
    : Infinity;
  const freshness = !verified
    ? "unverified"
    : age > staleDays
      ? "stale"
      : "fresh";
  if (
    batch.sourceStatus === "closed" ||
    (validDate(batch.deadline) && batch.deadline < today)
  )
    calculated = "closed";
  else if (validDate(batch.startDate) && batch.startDate > today)
    calculated = "upcoming";
  else if (
    batch.sourceStatus === "upcoming" &&
    validDate(batch.startDate) &&
    batch.startDate <= today
  )
    calculated = "unverified";
  else if (!["open", "rolling", "upcoming"].includes(calculated))
    calculated = "unverified";
  // A scheduled opening is not evidence that the application portal actually opened.
  const effective =
    calculated === "closed"
      ? "closed"
      : calculated === "unverified"
        ? "unverified"
        : freshness !== "fresh"
          ? freshness
          : calculated === "upcoming"
            ? "upcoming"
            : "active";
  return { calculated, freshness, effective, age };
}
export function joinBatches(data) {
  const orgs = new Map(data.organizations.map((o) => [o.id, o]));
  const industries = new Map(data.industries.map((i) => [i.id, i]));
  return data.companies.map((b) => {
    const org = orgs.get(b.organizationId);
    if (!org) throw new Error("招聘批次缺少企业关联");
    return {
      ...b,
      company: org.name,
      nature: org.nature,
      groupId: org.groupId,
      industryId: org.industryId,
      industry: industries.get(org.industryId)?.name ?? "未分类",
    };
  });
}
export function defaultFilters(meta) {
  return {
    edition: meta.defaultEdition,
    season: meta.defaultSeason,
    type: "all",
    conversion: "all",
    city: "all",
    group: "all",
    industry: "all",
    nature: "all",
    status: "live",
    sort: "deadline",
    q: "",
  };
}
// 有当前可投或近 14 天核验的记录时用 live；整库都已陈旧时退回 stale，保证首屏非空；
// 连陈旧记录都没有（例如全部已截止）时用 all，至少不误报“没有符合条件的机会”。
export function defaultStatus(
  batches,
  today = todayCN(),
  staleDays = 7,
  graceDays = RECENT_STALE_DAYS,
) {
  let hasStale = false;
  for (const batch of batches) {
    const state = statusOf(batch, today, staleDays);
    if (state.effective === "active") return "live";
    if (state.effective === "stale") {
      hasStale = true;
      if (state.age <= graceDays) return "live";
    }
  }
  return hasStale ? "stale" : "all";
}
export function readFilters(params, data, today = todayCN()) {
  const f = defaultFilters(data.meta);
  const all = (items) => ["all", ...items];
  const allowed = {
    edition: all(data.meta.editions),
    season: all(Object.keys(SEASONS)),
    type: all(Object.keys(TYPES)),
    conversion: all(Object.keys(CONVERSIONS)),
    city: all([...new Set(data.companies.flatMap((b) => b.locations))]),
    group: all(data.groups.map((g) => g.id)),
    industry: all(data.industries.map((i) => i.id)),
    nature: all(Object.keys(NATURES)),
    status: all(Object.keys(STATUSES)),
    sort: Object.keys(SORTS),
  };
  for (const [key, values] of Object.entries(allowed))
    if (values.includes(params.get(key))) f[key] = params.get(key);
  // Restore legacy links without continuing to store mixed dimensions.
  if (params.get("type") === "autumn") {
    f.type = "all";
    f.season = "autumn";
  }
  if (params.get("type") === "conversion") {
    f.type = "internship";
    f.conversion = "yes";
  }
  if (
    f.group !== "all" &&
    !data.industries.some((i) => i.id === f.industry && i.groupId === f.group)
  )
    f.industry = "all";
  // live 是“可投 + 近 14 天核验”的默认集合，需要按实际数据决定能不能这样展示
  if (f.status === "live")
    f.status = defaultStatus(
      data.companies,
      today,
      data.meta.staleAfterDays,
    );
  f.q = (params.get("q") || "").trim().slice(0, 200);
  return f;
}
export function writeFilters(filters) {
  return new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== ""),
  );
}
export function matches(batch, f, today, staleDays) {
  if (
    f.edition !== "all" &&
    !batch.editions.includes("unrestricted") &&
    !batch.editions.includes(f.edition)
  )
    return false;
  for (const [filter, field] of Object.entries({
    season: "season",
    type: "employmentType",
    conversion: "conversion",
    group: "groupId",
    industry: "industryId",
    nature: "nature",
  })) {
    if (f[filter] !== "all" && batch[field] !== f[filter]) return false;
  }
  if (f.city !== "all" && !batch.locations.includes(f.city)) return false;
  if (f.status !== "all") {
    const state = statusOf(batch, today, staleDays);
    if (f.status === "live") {
      // 默认视图：当前可投 + 近 14 天核验过的陈旧记录
      const live =
        state.effective === "active" ||
        (state.effective === "stale" && state.age <= RECENT_STALE_DAYS);
      if (!live) return false;
    } else {
      // 待复核把“需要重新核验”和“信息待核验”合成一个入口，方便一键看待确认的资料
      const wanted =
        f.status === "pending" ? ["stale", "unverified"] : [f.status];
      if (!wanted.includes(state.effective)) return false;
    }
  }
  const haystack = [
    batch.company,
    batch.batchName,
    batch.industry,
    ...batch.positions,
    ...batch.majors,
    ...batch.locations,
  ]
    .join(" ")
    .toLocaleLowerCase();
  return f.q
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((term) => haystack.includes(term));
}
export function sortBatches(batches, sort) {
  const collator = new Intl.Collator("zh-CN");
  return [...batches].sort((a, b) => {
    let primary = 0;
    if (sort === "deadline")
      primary = (validDate(a.deadline) ? a.deadline : "9999").localeCompare(
        validDate(b.deadline) ? b.deadline : "9999",
      );
    if (sort === "updated")
      primary = (validDate(b.verifiedAt) ? b.verifiedAt : "").localeCompare(
        validDate(a.verifiedAt) ? a.verifiedAt : "",
      );
    return (
      primary ||
      collator.compare(a.company, b.company) ||
      a.id.localeCompare(b.id)
    );
  });
}
export function calendarEvents(batches, filters, today, staleDays) {
  return batches
    .filter((b) => matches(b, { ...filters, status: "all" }, today, staleDays))
    .flatMap((batch) =>
      ["startDate", "deadline"]
        .filter((key) => validDate(batch[key]))
        .map((key) => ({
          id: batch.id + "-" + key,
          date: batch[key],
          kind: key === "deadline" ? "截止" : "开放",
          batch,
        })),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
