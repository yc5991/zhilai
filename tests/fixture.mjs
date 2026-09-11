// Fictional test data only. Never imported by the application or release process.
export function fixture(today = "2026-09-11") {
  const shift = (days) =>
    new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  const source = {
    title: "测试公告（虚构，不可用于投递）",
    url: "https://www.example.com/recruitment",
    sourceType: "official-site",
    publishedAt: shift(-20),
  };
  const base = {
    id: "test-active",
    organizationId: "test-org",
    batchName: "虚构企业秋招测试批次",
    season: "autumn",
    employmentType: "graduate",
    conversion: "unknown",
    editions: ["2027"],
    positions: ["研发", "产品", "设计", "运营", "财务"],
    locations: ["上海", "北京"],
    majors: ["计算机", "不限专业（测试）"],
    education: "本科及以上（测试）",
    graduationWindow: "请勿据此投递",
    startDate: shift(-5),
    deadline: shift(5),
    deadlineText: null,
    sourceStatus: "open",
    sources: [source],
    verifiedAt: today,
    applyUrl: "https://www.example.com/apply",
    announcementUrl: source.url,
    process: "测试笔试 → 测试面试",
    applicationLimit: "最多两个方向（测试）",
    notes: "这是隔离测试样本，不是真实招聘信息",
    salaryBand: null,
  };
  return {
    meta: {
      projectTitle: "职来",
      datasetVersion: "test-only",
      frameworkOnly: true,
      defaultEdition: "2027",
      defaultSeason: "autumn",
      editions: ["2026", "2027", "2028"],
      staleAfterDays: 7,
      updatedAt: today,
    },
    groups: [
      { id: "technology", name: "科技互联网", description: "测试分类" },
      { id: "finance", name: "金融", description: "测试分类" },
    ],
    industries: [
      {
        id: "software",
        groupId: "technology",
        name: "软件服务",
        description: "测试行业",
      },
    ],
    organizations: [
      {
        id: "test-org",
        name: "样本企业（虚构）",
        groupId: "technology",
        industryId: "software",
        nature: "private",
      },
    ],
    companies: [
      base,
      {
        ...base,
        id: "test-expired",
        batchName: "已过期测试批次",
        deadline: shift(-1),
      },
      {
        ...base,
        id: "test-upcoming",
        batchName: "未来开放测试批次",
        startDate: shift(7),
        deadline: shift(15),
        sourceStatus: "upcoming",
      },
      {
        ...base,
        id: "test-stale",
        batchName: "需重新核验测试批次",
        verifiedAt: shift(-8),
      },
      {
        ...base,
        id: "test-conversion",
        batchName: "不限届别可转正实习（测试）",
        employmentType: "internship",
        conversion: "yes",
        editions: ["unrestricted"],
        deadline: null,
      },
      {
        ...base,
        id: "test-rolling",
        batchName: "滚动招聘测试批次",
        sourceStatus: "rolling",
        deadline: null,
      },
      {
        ...base,
        id: "test-unverified",
        batchName: "未核验测试批次",
        sourceStatus: "unverified",
        verifiedAt: null,
        applyUrl: null,
      },
      {
        ...base,
        id: "test-spring",
        batchName: "春招测试批次",
        season: "spring",
        locations: ["深圳"],
      },
    ],
  };
}
