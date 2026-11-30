import {
  SEASONS,
  TYPES,
  CONVERSIONS,
  NATURES,
  STATUSES,
  SORTS,
  PRIORITIES,
  SOURCE_TYPES,
  SOURCE_STATUSES,
  todayCN,
  validDate,
  formatDate,
  safeUrl,
  statusOf,
  joinBatches,
  defaultFilters,
  readFilters,
  writeFilters,
  matches,
  sortBatches,
  calendarEvents,
} from "./lib/domain.js";

const $ = (id) => document.getElementById(id);
const view = matchMedia("(max-width: 767px)");
const PAGE_SIZE = 20;
const state = {
  data: null,
  batches: [],
  filters: null,
  page: 1,
  day: todayCN(),
  month: todayCN(),
  preConversionType: null,
  notes: null,
};
let queryTimer;
let loading = false;
let detailTrigger;
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined && text !== null) element.textContent = String(text);
  if (className) element.className = className;
  return element;
};
function button(text, className) {
  const b = node("button", text, className);
  b.type = "button";
  return b;
}
function batchButton(batch, text, className) {
  const b = button(text, className);
  b.dataset.batch = batch.id;
  return b;
}
function externalLink(url, text, className) {
  const safe = safeUrl(url);
  if (!safe) return node("span", "入口待核验", "quiet");
  const a = node("a", text + " ↗", className);
  a.href = safe;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.setAttribute(
    "aria-label",
    text + "（新窗口打开 " + new URL(safe).hostname + "）",
  );
  return a;
}
function fillSelect(id, values, allLabel) {
  const select = $(id);
  const options = allLabel
    ? [["all", allLabel], ...Object.entries(values)]
    : Object.entries(values);
  select.replaceChildren(
    ...options.map(([value, label]) => {
      const option = node("option", label);
      option.value = value;
      return option;
    }),
  );
}
function guardData(data) {
  if (
    !data.meta ||
    !Array.isArray(data.meta.editions) ||
    !data.meta.editions.includes(data.meta.defaultEdition) ||
    !Object.hasOwn(SEASONS, data.meta.defaultSeason) ||
    !Number.isInteger(data.meta.staleAfterDays) ||
    data.meta.staleAfterDays < 1 ||
    data.meta.staleAfterDays > 30
  )
    throw new Error("数据配置无效");
  for (const key of ["groups", "industries", "organizations", "companies"]) {
    if (
      !Array.isArray(data[key]) ||
      data[key].some((item) => !item || typeof item.id !== "string")
    )
      throw new Error("数据结构无效：" + key);
  }
  for (const batch of data.companies) {
    for (const key of ["positions", "locations", "editions", "majors"])
      if (
        !Array.isArray(batch[key]) ||
        batch[key].some((v) => typeof v !== "string")
      )
        throw new Error("招聘字段无效");
    if (
      !Array.isArray(batch.sources) ||
      batch.sources.some((s) => !s || typeof s.title !== "string")
    )
      throw new Error("来源字段无效");
  }
}
let notesLoading = null;
// 长备注单独存放，点开详情时再取；列表先用精简数据渲染
function loadNotes() {
  if (state.notes) return Promise.resolve(state.notes);
  if (notesLoading) return notesLoading;
  notesLoading = fetch("./data/notes.json")
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      state.notes = data || {};
      return state.notes;
    })
    .catch(() => (state.notes = {}))
    .finally(() => {
      notesLoading = null;
    });
  return notesLoading;
}
async function loadData(attempt = 0) {
  if (loading) return;
  loading = true;
  $("retry").disabled = true;
  $("filterFields").disabled = true;
  $("sort").disabled = true;
  $("loadStatus").hidden = false;
  $("loadError").hidden = true;
  $("opportunities").setAttribute("aria-busy", "true");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let retrying = false;
  try {
    const names = [
      "meta",
      "groups",
      "industries",
      "organizations",
      "companies",
    ];
    // 重试时带时间戳并强制刷新缓存，避免坏缓存一直卡住
    const suffix = attempt > 0 ? "?retry=" + Date.now() : "";
    const entries = await Promise.all(
      names.map(async (name) => {
        const response = await fetch("./data/" + name + ".json" + suffix, {
          signal: controller.signal,
          cache: attempt > 0 ? "reload" : "default",
        });
        if (!response.ok) throw new Error("无法读取 " + name);
        return [name, await response.json()];
      }),
    );
    const data = Object.fromEntries(entries);
    guardData(data);
    const batches = joinBatches(data);
    state.data = data;
    state.batches = batches;
    state.day = todayCN();
    state.filters = readFilters(
      new URLSearchParams(location.search),
      data,
      state.day,
    );
    state.page = 1;
    initializeControls();
    render();
    syncUrl(false);
    $("filterFields").disabled = false;
    $("sort").disabled = false;
    // 列表渲染完成后再空闲取备注，点开详情基本秒开
    if ("requestIdleCallback" in window)
      requestIdleCallback(() => loadNotes(), { timeout: 3000 });
    else setTimeout(loadNotes, 1500);
  } catch (error) {
    console.error("职来清单加载失败", error);
    if (attempt < 2) {
      retrying = true;
      loading = false;
      clearTimeout(timer);
      $("loadStatus").hidden = false;
      $("loadStatus").textContent = "读取中断，正在自动重试…";
      setTimeout(() => loadData(attempt + 1), 600);
      return;
    }
    state.data = null;
    $("loadError").hidden = false;
    $("results").replaceChildren();
    $("emptyState").hidden = true;
    $("pagination").hidden = true;
    $("resultCount").textContent = "清单读取失败";
    $("dataUpdated").textContent = "暂时无法读取";
    $("industryGuide").replaceChildren();
    $("calendarEvents").replaceChildren();
    $("calendarSummary").textContent = "清单加载成功后可查看招聘日历";
  } finally {
    clearTimeout(timer);
    window.__zhilaiDone = !retrying;
    loading = false;
    if (!retrying) $("loadStatus").hidden = true;
    $("retry").disabled = false;
    $("opportunities").removeAttribute("aria-busy");
  }
}
function initializeControls() {
  const { data } = state;
  fillSelect(
    "edition",
    Object.fromEntries(data.meta.editions.map((e) => [e, e + " 届"])),
    "全部届别",
  );
  fillSelect("type", TYPES, "全部性质");
  fillSelect(
    "city",
    Object.fromEntries(
      [...new Set(state.batches.flatMap((b) => b.locations))]
        .sort((a, b) => a.localeCompare(b, "zh-CN"))
        .map((c) => [c, c]),
    ),
    "全部城市",
  );
  fillSelect(
    "group",
    Object.fromEntries(data.groups.map((g) => [g.id, g.name])),
    "全部大类",
  );
  fillSelect("nature", NATURES, "全部企业");
  fillSelect("conversion", CONVERSIONS, "不限制");
  fillSelect("status", STATUSES, "全部状态");
  fillSelect("sort", SORTS);
  $("calendarDate").value = state.month;
  const total = state.batches.length;
  let staleCount = 0;
  for (const batch of state.batches)
    if (
      statusOf(batch, state.day, data.meta.staleAfterDays).effective === "stale"
    )
      staleCount += 1;
  const updatedAt = validDate(data.meta.updatedAt) ? data.meta.updatedAt : null;
  const ageDays = updatedAt
    ? Math.max(
        0,
        Math.round(
          (Date.parse(state.day) - Date.parse(updatedAt)) / 86400000,
        ),
      )
    : 0;
  $("dataUpdated").textContent = updatedAt
    ? "数据更新 " +
      formatDate(updatedAt) +
      (ageDays ? "（" + ageDays + " 天前）" : "")
    : "尚无正式招聘数据";
  const notice = $("dataNotice");
  notice.textContent = total
    ? "数据截止 " +
      (updatedAt ? formatDate(updatedAt) : "未说明") +
      " · 全库 " +
      total +
      " 条" +
      (staleCount ? "，其中 " + staleCount + " 条需重新核验" : "") +
      (ageDays > data.meta.staleAfterDays
        ? "；数据已 " +
          ageDays +
          " 天未复核，默认一并展示待重新核验的机会，投递前请打开官方公告确认"
        : "")
    : "尚未收录正式招聘批次";
  notice.hidden = !total;
  document.title =
    "职来 · 大学生求职工具" + (data.meta.frameworkOnly ? "（框架预览）" : "");
  renderGuides();
}
function syncControls() {
  fillSelect(
    "industry",
    Object.fromEntries(
      state.data.industries
        .filter(
          (i) =>
            state.filters.group === "all" || i.groupId === state.filters.group,
        )
        .map((i) => [i.id, i.name]),
    ),
    "全部行业",
  );
  for (const [key, value] of Object.entries(state.filters))
    if ($(key) && !(key === "q" && document.activeElement === $(key)))
      $(key).value = value;
  $("seasonTabs").replaceChildren(
    ...Object.entries({ all: "全部招聘季", ...SEASONS }).map(([key, label]) => {
      const b = button(label);
      b.dataset.season = key;
      b.setAttribute("aria-pressed", String(state.filters.season === key));
      return b;
    }),
  );
  const advanced = [
    "group",
    "industry",
    "nature",
    "conversion",
    "status",
  ].filter((key) => state.filters[key] !== "all").length;
  $("advancedCount").textContent = advanced ? "(" + advanced + ")" : "";
}
function syncUrl(push = true) {
  const url = new URL(location.href);
  url.search = writeFilters(state.filters).toString();
  if (url.href !== location.href)
    history[push ? "pushState" : "replaceState"](null, "", url);
}
function render() {
  if (!state.data) return;
  syncControls();
  const f = state.filters;
  const matching = sortBatches(
    state.batches.filter((b) =>
      matches(b, f, state.day, state.data.meta.staleAfterDays),
    ),
    f.sort,
  );
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const count = $("resultCount");
  const companies = new Set(matching.map((b) => b.organizationId)).size;
  count.replaceChildren(
    node("span", "共计 "),
    node("strong", companies),
    node("span", " 家企业 / "),
    node("strong", matching.length),
    node("span", " 条机会"),
  );
  if (f.status !== "all")
    count.prepend(node("span", STATUSES[f.status] + " · ", "quiet"));
  $("emptyState").hidden = matching.length > 0;
  $("emptyReset").hidden = state.batches.length === 0;
  if (!matching.length) {
    $("emptyTitle").textContent = state.batches.length
      ? "没有符合条件的机会"
      : "第一批招聘信息，核验后见";
    $("emptyMessage").textContent = state.batches.length
      ? "试试放宽城市、届别或招聘状态，也可以清空筛选查看全部清单"
      : "目前尚未收录正式招聘批次。企业入口、适用届别和时间核对完成后，会在这里公开";
  }
  const slice = matching.slice(
    (state.page - 1) * PAGE_SIZE,
    state.page * PAGE_SIZE,
  );
  $("results").replaceChildren();
  if (slice.length) {
    if (view.matches) $("results").append(...slice.map(renderCard));
    else {
      const wrap = node("div", null, "table-wrap"),
        table = node("table");
      const caption = node(
        "caption",
        "招聘机会清单，企业名称可打开完整条件与来源",
        "sr-only",
      );
      const head = node("thead"),
        row = node("tr");
      for (const title of [
        "企业 / 招聘批次",
        "岗位方向",
        "城市 / 适用届别",
        "招聘状态 / 时间",
        "查看与申请",
      ]) {
        const th = node("th", title);
        th.scope = "col";
        row.append(th);
      }
      head.append(row);
      const body = node("tbody");
      body.append(...slice.map(renderRow));
      table.append(caption, head, body);
      wrap.append(table);
      $("results").append(wrap);
    }
  }
  $("pagination").hidden = pages < 2;
  $("previous").disabled = state.page === 1;
  $("next").disabled = state.page === pages;
  $("pageLabel").textContent = state.page + " / " + pages + " 页";
  renderCalendar();
}
function labels(batch) {
  return (
    SEASONS[batch.season] +
    " · " +
    TYPES[batch.employmentType] +
    (batch.employmentType === "internship"
      ? " · " + CONVERSIONS[batch.conversion]
      : "")
  );
}
function editions(batch) {
  return batch.editions.includes("unrestricted")
    ? "不限毕业届别"
    : batch.editions.map((e) => e + " 届").join("、");
}
function deadlineLabel(batch) {
  if (validDate(batch.deadline)) return formatDate(batch.deadline) + " 截止";
  if (batch.deadlineText) return textDateLabel(batch.deadlineText);
  return batch.sourceStatus === "rolling"
    ? "官方说明滚动招聘"
    : "截止日期未说明";
}
function locationLabel(batch) {
  return batch.locations.length ? batch.locations.join("、") : "城市未说明";
}
// 研究稿里的时间有时只精确到月份或带“预计”字样，按原文转成中文写法
function textDateLabel(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(.*)$/.exec(String(value).trim());
  if (!match) return String(value).trim();
  let label = match[1] + " 年 " + Number(match[2]) + " 月";
  if (match[3]) label += Number(match[3]) + " 日";
  const tail = (match[4] || "").replace(/^[（(]|[）)]$/g, "").trim();
  return label + (tail ? "（" + tail + "）" : "");
}
function startLabel(batch) {
  if (validDate(batch.startDate)) return formatDate(batch.startDate);
  return textDateLabel(batch.startText) || "未说明";
}
function badge(batch) {
  const s = statusOf(batch, state.day, state.data.meta.staleAfterDays);
  return node("span", STATUSES[s.effective], "badge " + s.effective);
}
function tags(batch) {
  const list = node("div", null, "tags");
  list.append(
    ...batch.positions.slice(0, 4).map((p) => node("span", p, "tag")),
  );
  if (batch.positions.length > 4)
    list.append(
      batchButton(
        batch,
        "+" + (batch.positions.length - 4) + " 个方向",
        "more-tag",
      ),
    );
  return list;
}
function renderRow(batch) {
  const tr = node("tr");
  const company = node("td");
  company.append(
    batchButton(batch, batch.company, "company-button"),
    node("span", batch.batchName, "subline"),
    node(
      "span",
      batch.nature === "unknown"
        ? batch.industry
        : batch.industry + " · " + NATURES[batch.nature],
      "subline",
    ),
  );
  const positions = node("td");
  positions.append(node("span", labels(batch), "subline"), tags(batch));
  const location = node("td");
  location.append(
    node("span", locationLabel(batch)),
    node("span", editions(batch), "subline"),
  );
  const time = node("td");
  time.append(
    badge(batch),
    node("span", deadlineLabel(batch), "subline"),
    node("span", "核验 " + formatDate(batch.verifiedAt), "subline"),
  );
  const actions = node("td");
  const actionList = node("div", null, "row-actions");
  actionList.append(batchButton(batch, "查看详情", "text-button"));
  actions.append(actionList);
  tr.append(company, positions, location, time, actions);
  return tr;
}
function renderCard(batch) {
  const article = node("article", null, "job-card");
  const top = node("div", null, "card-top"),
    title = node("div");
  title.append(
    batchButton(batch, batch.company, "company-button"),
    node("span", batch.batchName, "subline"),
  );
  top.append(title, badge(batch));
  article.append(
    top,
    node("p", labels(batch), "card-meta"),
    tags(batch),
    node("p", locationLabel(batch) + " · " + editions(batch), "card-meta"),
  );
  const bottom = node("div", null, "card-bottom"),
    time = node("div");
  time.append(
    node("p", deadlineLabel(batch)),
    node("span", "核验 " + formatDate(batch.verifiedAt), "subline"),
  );
  bottom.append(time, externalLink(batch.applyUrl, "官方投递", "apply-link"));
  article.append(bottom);
  return article;
}
function renderGuides() {
  $("industryGuide").replaceChildren(
    ...state.data.groups.map((group) => {
      const details = node("details", null, "guide-item");
      details.append(node("summary", group.name));
      const body = node("div", null, "guide-body");
      body.append(node("p", group.description));
      const industries = state.data.industries.filter(
        (i) => i.groupId === group.id,
      );
      if (!industries.length)
        body.append(
          node("p", "细分行业与行业介绍待核验，暂不提供景气度或薪资判断"),
        );
      for (const industry of industries) {
        body.append(node("h3", industry.name), node("p", industry.description));
        if (industry.outlook) {
          body.append(
            node("p", industry.outlook.summary),
            node("p", "核验 " + formatDate(industry.outlook.verifiedAt)),
          );
          for (const source of industry.outlook.sources)
            body.append(externalLink(source.url, source.title));
        }
      }
      const action = button("查看这一行业的机会");
      action.dataset.group = group.id;
      body.append(action);
      details.append(body);
      return details;
    }),
  );
}
function renderCalendar() {
  const events = calendarEvents(
    state.batches,
    state.filters,
    state.day,
    state.data.meta.staleAfterDays,
  );
  // 一次只看一天，用左右按钮翻页，避免一个月往下翻很久
  const date = state.month;
  const list = events.filter((e) => e.date === date);
  const weekday = "日一二三四五六"[new Date(date + "T00:00:00Z").getUTCDay()];
  $("calendarDate").value = date;
  $("calendarSummary").textContent =
    "周" +
    weekday +
    (date === state.day ? " · 今天" : "") +
    " · " +
    (list.length ? list.length + " 个日程" : "暂无日程");
  $("calendarEvents").replaceChildren(
    ...list.map((event) => {
      const item = node("li");
      const action = batchButton(event.batch, event.batch.company, "event-button");
      action.append(node("small", event.batch.batchName));
      item.append(node("span", event.kind, "event-kind"), action, badge(event.batch));
      return item;
    }),
  );
}
function showDetail(id, trigger) {
  const batch = state.batches.find((b) => b.id === id);
  if (!batch) return;
  detailTrigger = trigger;
  const content = $("detailContent");
  const h2 = node("h2", batch.company);
  h2.id = "detailTitle";
  content.replaceChildren(
    h2,
    node("p", batch.batchName, "quiet"),
    badge(batch),
  );
  const dl = node("dl");
  const fields = {
    招聘类型: labels(batch),
    所属行业: batch.industry,
    企业性质: NATURES[batch.nature],
    适用届别: editions(batch),
    毕业时间: batch.graduationWindow || "未说明",
    岗位方向: batch.positions.join("、"),
    工作城市: batch.locations.join("、"),
    学历要求: batch.education || "未说明",
    专业要求: batch.majors.length ? batch.majors.join("、") : "未说明",
    薪资说明: batch.salaryBand || "官方未说明",
    开始日期: startLabel(batch),
    截止日期: deadlineLabel(batch),
    截止补充: batch.deadlineText || "无补充说明",
    公告状态: SOURCE_STATUSES[batch.sourceStatus] || "未确认",
    投递优先级: PRIORITIES[batch.priority] || "未标注",
    行业景气度: batch.boom ? "★".repeat(batch.boom) + "（" + batch.boom + "/5）" : "未评估",
    最后核验: formatDate(batch.verifiedAt),
    申请限制: batch.applicationLimit || "未说明",
    招聘流程: batch.process || "未说明",
    其他说明: state.notes ? state.notes[batch.id] || "暂无" : "正在读取…",
  };
  let notesCell = null;
  for (const [label, text] of Object.entries(fields)) {
    const dd = node("dd", text);
    if (label === "其他说明") notesCell = dd;
    dl.append(node("dt", label), dd);
  }
  if (!state.notes)
    loadNotes().then(() => {
      if (notesCell.isConnected)
        notesCell.textContent = state.notes[batch.id] || "暂无";
    });
  content.append(dl, node("h3", "信息来源"));
  const list = node("ul", null, "sources");
  if (!batch.sources.length)
    content.append(
      node("p", "研究稿暂未提供可打开的官方链接，入口状态需要核实", "detail-note"),
    );
  for (const source of batch.sources) {
    const li = node("li");
    li.append(
      externalLink(source.url, source.title),
      node(
        "span",
        (SOURCE_TYPES[source.sourceType] || "其他来源") +
          " · 发布日期 " +
          formatDate(source.publishedAt),
        "subline",
      ),
    );
    list.append(li);
  }
  content.append(list);
  const actions = node("div", null, "detail-actions");
  actions.append(
    externalLink(batch.applyUrl, "打开官方投递入口", "apply-link"),
  );
  if (batch.announcementUrl)
    actions.append(
      externalLink(batch.announcementUrl, "查看招聘公告", "apply-link"),
    );
  content.append(
    actions,
    node(
      "p",
      "按北京时间计算，截止当天仍可投；最终以企业公告为准",
      "detail-note",
    ),
  );
  const s = statusOf(batch, state.day, state.data.meta.staleAfterDays);
  if (s.freshness !== "fresh")
    content.append(
      node(
        "p",
        s.freshness === "stale"
          ? "这条信息已超过核验时效，请先打开官方公告重新确认"
          : "这条信息尚缺有效核验，当前不列为可投机会",
        "detail-note",
      ),
    );
  $("batchDialog").showModal();
}
function changeFilters(push = true) {
  state.page = 1;
    render();
  syncUrl(push);
}
function resetFilters() {
  clearTimeout(queryTimer);
  state.preConversionType = null;
  state.filters = Object.fromEntries(
    Object.keys(defaultFilters(state.data.meta)).map((key) => [
      key,
      key === "q" ? "" : key === "sort" ? "deadline" : "all",
    ]),
  );
  changeFilters();
}
// All listeners, including retry, are attached exactly once before the first fetch.
$("retry").addEventListener("click", () => loadData(1));
$("filters").addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(queryTimer);
  if (state.data) {
    state.filters.q = $("q").value.trim();
    changeFilters(false);
  }
});
$("filters").addEventListener("change", (event) => {
  if (!state.data || event.target.tagName !== "SELECT") return;
  state.filters[event.target.id] = event.target.value;
  if (event.target.id === "group") state.filters.industry = "all";
  // 选“实习转正”自动把岗位性质切到实习，改回不限制时恢复原来的性质
  if (event.target.id === "conversion") {
    if (event.target.value !== "all") {
      if (state.filters.type !== "internship") {
        state.preConversionType = state.filters.type;
        state.filters.type = "internship";
      }
    } else if (state.filters.type === "internship" && state.preConversionType) {
      state.filters.type = state.preConversionType;
      state.preConversionType = null;
    }
  }
  if (event.target.id === "type" && event.target.value === "graduate")
    state.filters.conversion = "all";
  changeFilters();
});
$("q").addEventListener("input", () => {
  clearTimeout(queryTimer);
  if (state.data) state.filters.q = $("q").value.trim().slice(0, 200);
  queryTimer = setTimeout(() => {
    if (state.data) {
      state.filters.q = $("q").value.trim().slice(0, 200);
      changeFilters(false);
    }
  }, 180);
});
$("seasonTabs").addEventListener("click", (event) => {
  const target = event.target.closest("[data-season]");
  if (target && state.data) {
    state.filters.season = target.dataset.season;
    changeFilters();
  }
});
$("sort").addEventListener("change", () => {
  if (state.data) {
    state.filters.sort = $("sort").value;
    changeFilters();
  }
});
$("reset").addEventListener("click", () => state.data && resetFilters());
$("emptyReset").addEventListener("click", () => state.data && resetFilters());
$("previous").addEventListener("click", () => {
  state.page--;
  render();
  $("resultCount").scrollIntoView({ block: "start" });
});
$("next").addEventListener("click", () => {
  state.page++;
  render();
  $("resultCount").scrollIntoView({ block: "start" });
});
function shiftDay(offset) {
  state.month = new Date(Date.parse(state.month) + offset * 86400000)
    .toISOString()
    .slice(0, 10);
  if (state.data) renderCalendar();
}
$("prevDay").addEventListener("click", () => shiftDay(-1));
$("nextDay").addEventListener("click", () => shiftDay(1));
$("todayDay").addEventListener("click", () => {
  state.month = todayCN();
  if (state.data) renderCalendar();
});
$("calendarDate").addEventListener("change", () => {
  if (validDate($("calendarDate").value)) {
    state.month = $("calendarDate").value;
    if (state.data) renderCalendar();
  }
});
$("industryGuide").addEventListener("click", (event) => {
  const target = event.target.closest("[data-group]");
  if (target && state.data) {
    state.filters.group = target.dataset.group;
    state.filters.industry = "all";
    $("moreFilters").open = true;
    changeFilters();
    $("opportunities").scrollIntoView({ block: "start" });
  }
});
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-batch]");
  if (target && state.data) showDetail(target.dataset.batch, target);
});
$("closeDialog").addEventListener("click", () => $("batchDialog").close());
$("batchDialog").addEventListener("close", () => {
  if (detailTrigger?.isConnected) detailTrigger.focus();
});
window.addEventListener("popstate", () => {
  clearTimeout(queryTimer);
  if (state.data) {
    state.filters = readFilters(
      new URLSearchParams(location.search),
      state.data,
      state.day,
    );
    state.page = 1;
    render();
  }
});
view.addEventListener("change", render);
function refreshDay() {
  const day = todayCN();
  if (day !== state.day) {
    state.day = day;
    render();
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshDay();
});
window.addEventListener("focus", refreshDay);
setInterval(refreshDay, 60000);
loadData();
