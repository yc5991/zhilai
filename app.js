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
import {
  APPLICATION_STATUSES,
  BOARD_TABS,
  STORAGE_KEY,
  emptyStore,
  normalizeStore,
  getRecord,
  upsertRecord,
  summarize,
  matchesBoard,
  exportJson,
  exportPayload,
  importPayload,
  isTracked,
} from "./lib/applications.js";
import { buildCalendar } from "./lib/ics.js";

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
  store: emptyStore(),
  board: "all",
};
let queryTimer;
let loading = false;
let detailTrigger;

// ---- 个人投递看板：状态只存在本机 localStorage，不上传 ----
function loadStore() {
  try {
    return normalizeStore(localStorage.getItem(STORAGE_KEY));
  } catch {
    return emptyStore();
  }
}
function trackerNote(message) {
  const el = $("trackerNote");
  if (!el) return;
  el.textContent = message;
  clearTimeout(trackerNote.timer);
  trackerNote.timer = setTimeout(() => {
    el.textContent = "";
  }, 6000);
}
function persistStore(next, message, { sync = true } = {}) {
  state.store = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    if (message) trackerNote(message);
  } catch {
    trackerNote("浏览器不允许本地存储，本次标记只在当前页面有效");
  }
  renderTracker();
  render();
  if (sync) scheduleCloudPush();
}
function setStatus(batchId, status, note) {
  const patch = note === undefined ? { status } : { status, note };
  persistStore(upsertRecord(state.store, batchId, patch), "已保存到本机");
}
function download(filename, text, type) {
  const blob = new Blob([text], { type: type + ";charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function currentMatching() {
  const f = state.filters;
  // 个人 Tab 下放开外层「当前可投 / 已截止」限制：已截止但仍在推进或已 OC 的公司必须始终可见
  const statusFilter = state.board === "all" ? f.status : "all";
  return sortBatches(
    state.batches.filter(
      (b) =>
        matches(
          b,
          { ...f, status: statusFilter },
          state.day,
          state.data.meta.staleAfterDays,
        ) && matchesBoard(state.store, b.id, state.board),
    ),
    f.sort,
  );
}
// ---- 云同步：免注册同步码；没配码时完全退回本地 localStorage ----
const SYNC_CODE_KEY = "zhilai.sync-code.v1";
const CLOUD_BASE = "/zhilai-api";
const CLOUD_ENABLED = window.location.origin === "https://copyorange.cn";
let cloudTimer;
function syncCode() {
  if (!CLOUD_ENABLED) return "";
  try {
    return localStorage.getItem(SYNC_CODE_KEY) || "";
  } catch {
    return "";
  }
}
function setSyncCode(code) {
  try {
    if (code) localStorage.setItem(SYNC_CODE_KEY, code);
    else localStorage.removeItem(SYNC_CODE_KEY);
  } catch {
    /* 隐私模式下忽略，仍可手动同步 */
  }
  const input = $("syncCode");
  if (input) input.value = code;
  setCloudStatus(code ? "已绑定同步码，改动 3 秒后自动上传" : "未启用，记录只在本机");
}
function setCloudStatus(text) {
  const el = $("cloudStatus");
  if (el) el.textContent = text;
}
function cloudPayload(updatedAt = Date.now()) {
  return { data: exportPayload(state.store, state.data?.meta ?? {}), updatedAt };
}
async function cloudRequest(path, options) {
  if (!CLOUD_ENABLED) throw new Error("云同步仅在职来官网提供");
  const response = await fetch(CLOUD_BASE + path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || "同步失败");
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}
function mergeRemoteRecords(records) {
  let merged = state.store;
  let changed = 0;
  for (const row of Array.isArray(records) ? records : []) {
    if (!row || typeof row.batchId !== "string") continue;
    const local = merged.records[row.batchId];
    const remoteAt = Date.parse(row.updatedAt) || 0;
    const localAt = local ? Date.parse(local.updatedAt) || 0 : 0;
    // 两边都改过时 updatedAt 较新的胜出
    if (remoteAt > localAt) {
      try {
        merged = upsertRecord(merged, row.batchId, row, new Date(remoteAt || Date.now()));
        changed += 1;
      } catch {
        /* 忽略远端非法 batchId */
      }
    }
  }
  return { merged, changed };
}
async function cloudPush() {
  const code = syncCode();
  if (!code) {
    setCloudStatus("先填或生成同步码");
    return;
  }
  setCloudStatus("正在同步…");
  const syncPath = "/sync/" + encodeURIComponent(code);
  let baseRemoteAt = 0;
  try {
    const remote = await cloudRequest(syncPath, { method: "GET" });
    baseRemoteAt = Number(remote.updatedAt) || 0;
    const { merged, changed } = mergeRemoteRecords(remote.data?.records);
    if (changed) persistStore(merged, "上传前已合并云端 " + changed + " 条更新", { sync: false });
  } catch (error) {
    if (error.status !== 404) {
      setCloudStatus("无法核对云端版本，暂不覆盖，继续保留本地记录");
      return;
    }
  }

  const putSnapshot = (versionAt) =>
    cloudRequest(syncPath, {
      method: "PUT",
      body: JSON.stringify(cloudPayload(Math.max(Date.now(), versionAt + 1))),
    });

  try {
    await putSnapshot(baseRemoteAt);
    setCloudStatus("已上传 · " + new Date().toLocaleTimeString("zh-CN"));
  } catch (error) {
    if (error.status === 409) {
      const { merged, changed } = mergeRemoteRecords(error.body?.data?.records);
      if (changed) persistStore(merged, "检测到并发修改，已合并 " + changed + " 条", { sync: false });
      try {
        await putSnapshot(Number(error.body?.updatedAt) || baseRemoteAt);
        setCloudStatus("已自动合并并上传 · " + new Date().toLocaleTimeString("zh-CN"));
        return;
      } catch (retryError) {
        error = retryError;
      }
    }
    setCloudStatus(
      error.status === 429
        ? "同步太频繁，稍后再试"
        : error.status === 413
          ? "记录超过 256 KB，先清理旧记录"
          : "上传失败，本地记录不受影响",
    );
  }
}
async function cloudPull() {
  const code = syncCode();
  if (!code) {
    setCloudStatus("先填或生成同步码");
    return;
  }
  setCloudStatus("正在合并…");
  try {
    const body = await cloudRequest("/sync/" + encodeURIComponent(code), { method: "GET" });
    const { merged, changed } = mergeRemoteRecords(body.data?.records);
    if (changed) persistStore(merged, "已从云端合并 " + changed + " 条", { sync: false });
    setCloudStatus(changed ? "已合并 " + changed + " 条" : "云端没有更新的记录");
  } catch (error) {
    setCloudStatus(error.status === 404 ? "这个同步码还没有云端数据" : "拉取失败，继续用本地记录");
  }
}
async function cloudGenerate() {
  try {
    const body = await cloudRequest("/sync", { method: "POST", body: "{}" });
    setSyncCode(body.code);
    await cloudPush();
  } catch {
    setCloudStatus("生成同步码失败，可以稍后再试");
  }
}
function scheduleCloudPush() {
  if (!syncCode()) return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => void cloudPush(), 3000);
}

function renderTracker() {
  const bar = $("tracker");
  if (!bar) return;
  if (!state.data) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const stats = summarize(state.store);
  $("trackerStats").textContent =
    "在投 " +
    stats.active +
    " · 已结束 " +
    stats.closed +
    " · OC " +
    stats.offer +
    " · 收藏 " +
    stats.saved;
  const counts = {
    all: state.batches.length,
    mine: stats.tracked,
    saved: stats.saved,
    applied: stats.applied,
    written: stats.written,
    interview: stats.interview,
    offer: stats.offer,
    closed: stats.closed,
  };
  $("trackerTabs").replaceChildren(
    ...BOARD_TABS.map(([key, label]) => {
      const b = button(label);
      b.dataset.board = key;
      b.setAttribute("aria-pressed", String(state.board === key));
      if (counts[key]) b.append(node("span", counts[key], "tab-count"));
      return b;
    }),
  );
  const hasAnyDeadline = state.batches.some((b) => validDate(b.deadline));
  $("exportIcs").disabled = !hasAnyDeadline;
  $("exportBackup").disabled = stats.tracked === 0;
}
function statusControl(batch) {
  const wrap = node("label", null, "status-control");
  wrap.append(node("span", "投递进度", "sr-only"));
  const select = node("select");
  select.dataset.statusFor = batch.id;
  select.setAttribute("aria-label", batch.company + " 的投递状态");
  for (const [key, label] of Object.entries(APPLICATION_STATUSES)) {
    const option = node("option", label);
    option.value = key;
    select.append(option);
  }
  select.value = getRecord(state.store, batch.id).status;
  wrap.append(select);
  return wrap;
}
function myApplicationSection(batch) {
  const section = node("section", null, "my-application");
  section.append(node("h3", "我的投递"));
  const record = getRecord(state.store, batch.id);
  const select = statusControl(batch);
  const label = node("label", null, "note-field");
  label.append(node("span", "个人备注"));
  const noteInput = node("textarea");
  noteInput.rows = 2;
  noteInput.maxLength = 200;
  noteInput.value = record.note;
  noteInput.placeholder = "投递岗位、内推码、联系人…（只存本机）";
  noteInput.dataset.noteFor = batch.id;
  label.append(noteInput);
  const save = button("保存记录", "apply-link");
  save.dataset.saveFor = batch.id;
  section.append(select, label, save, node("span", "未投且没有备注时不保存", "quiet"));
  return section;
}
function exportDeadlines() {
  if (!state.data) return;
  // 优先只导「收藏 + 已投（含后续阶段）」里带截止日期的批次，避免把整个清单刷进日历
  const marked = ["saved", "applied", "written", "interview", "offer"];
  const preferred = state.batches.filter(
    (b) => marked.includes(getRecord(state.store, b.id).status) && validDate(b.deadline),
  );
  const scope = preferred.length
    ? preferred
    : currentMatching().filter((b) => validDate(b.deadline));
  if (!scope.length) {
    trackerNote("当前没有带截止日期的批次可导出");
    return;
  }
  // 没有标记过任何批次，或一次要导很多条时，先确认条数
  if (!preferred.length || scope.length > 30) {
    const source = preferred.length ? "收藏与已投" : "当前筛选结果";
    if (!window.confirm("将导出 " + scope.length + " 个截止日程（来自" + source + "），继续？"))
      return;
  }
  const events = scope.map((batch) => {
    const record = getRecord(state.store, batch.id);
    const description = [
      labels(batch),
      locationLabel(batch) + " · " + editions(batch),
      "官方投递：" + (safeUrl(batch.applyUrl) || "入口待核验"),
      record.note ? "我的备注：" + record.note : null,
      "按北京时间计算，截止当天仍可投；提醒在截止前 3 天",
    ]
      .filter(Boolean)
      .join("\n");
    return {
      id: batch.id + "-deadline",
      date: batch.deadline,
      summary: batch.company + " · " + batch.batchName + " 截止",
      description,
      url: safeUrl(batch.applyUrl) || undefined,
      alarmDays: 3,
    };
  });
  download("zhilai-deadlines-" + state.day + ".ics", buildCalendar(events), "text/calendar");
  trackerNote("已导出 " + events.length + " 个截止日程，导入日历后提前 3 天提醒");
}
function exportBackup() {
  if (!state.data) return;
  const stats = summarize(state.store);
  if (!stats.tracked) {
    trackerNote("还没有需要备份的投递记录");
    return;
  }
  download(
    "zhilai-applications-" + state.day + ".json",
    exportJson(state.store, state.data.meta),
    "application/json",
  );
  trackerNote("已备份 " + stats.tracked + " 条记录");
}
async function importBackup(file) {
  if (!file || !state.data) return;
  try {
    const { store, skipped } = importPayload(await file.text());
    let created = 0;
    let updated = 0;
    let older = 0;
    let merged = state.store;
    for (const [batchId, record] of Object.entries(store.records)) {
      const existing = merged.records[batchId];
      if (!existing) {
        merged = upsertRecord(merged, batchId, record, new Date(record.updatedAt));
        created += 1;
        continue;
      }
      const incoming = Date.parse(record.updatedAt) || 0;
      const current = Date.parse(existing.updatedAt) || 0;
      // 同一条记录以 updatedAt 较新者胜出，旧备份不会覆盖新进度
      if (incoming > current) {
        merged = upsertRecord(merged, batchId, record, new Date(record.updatedAt));
        updated += 1;
      } else {
        older += 1;
      }
    }
    if (!created && !updated) {
      trackerNote("备份里没有比本机更新的记录（跳过 " + older + " 条）");
      return;
    }
    persistStore(
      merged,
      "已恢复：新增 " +
        created +
        " · 更新 " +
        updated +
        " · 跳过 " +
        (older + skipped) +
        "（无效 " +
        skipped +
        "）",
    );
  } catch (error) {
    console.error("备份恢复失败", error);
    trackerNote("备份文件无法读取：" + error.message);
  }
}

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
    !Object.prototype.hasOwnProperty.call(SEASONS, data.meta.defaultSeason) ||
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
  const timer = setTimeout(() => controller.abort(), 25000);
  // 网络慢时先给个反馈，别让人以为卡死
  const slowTimer = setTimeout(() => {
    if (!window.__zhilaiDone)
      $("loadStatus").textContent = "网络较慢，正在加载招聘数据…";
  }, 5000);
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
    // 绑定过同步码就静默拉一次云端，失败不影响本地使用
    if (CLOUD_ENABLED) {
      $("cloudToggle").hidden = false;
      setSyncCode(syncCode());
      if (syncCode()) void cloudPull();
    }
  } catch (error) {
    console.error("职来清单加载失败", error);
    // iOS Safari 会把后台标签页的请求冻结/中断：先别报错，回前台再试
    if (document.hidden) {
      retrying = true;
      loading = false;
      clearTimeout(timer);
      clearTimeout(slowTimer);
      $("loadStatus").hidden = false;
      $("loadStatus").textContent = "回到页面后会自动继续加载…";
      return;
    }
    if (attempt < 2) {
      retrying = true;
      loading = false;
      clearTimeout(timer);
      clearTimeout(slowTimer);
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
    $("datasetState").textContent = "资料状态读取失败";
    $("dataUpdated").textContent = "暂时无法读取";
    $("industryGuide").replaceChildren();
    $("calendarEvents").replaceChildren();
    $("calendarSummary").textContent = "清单加载成功后可查看招聘日历";
  } finally {
    clearTimeout(timer);
    clearTimeout(slowTimer);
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
        Math.round((Date.parse(state.day) - Date.parse(updatedAt)) / 86400000),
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
// 资料整体状态与筛选结果分开显示，避免把核验积压读成岗位稀少
function datasetCounts() {
  const counts = { active: 0, upcoming: 0, closed: 0, stale: 0, unverified: 0 };
  for (const batch of state.batches)
    counts[statusOf(batch, state.day, state.data.meta.staleAfterDays).effective] += 1;
  return counts;
}
function render() {
  if (!state.data) return;
  syncControls();
  renderTracker();
  const f = state.filters;
  const matching = currentMatching();
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const count = $("resultCount");
  const counts = datasetCounts();
  const pendingTotal = counts.stale + counts.unverified;
  $("datasetState").textContent =
    "收录 " + state.batches.length + " 条批次 · 当前可投 " + counts.active + " 条 · 待复核 " + pendingTotal + " 条 · 已截止 " + counts.closed + " 条" +
    (counts.upcoming ? " · 尚未开放 " + counts.upcoming + " 条" : "");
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
  if (state.board !== "all") {
    const boardLabel = BOARD_TABS.find(([key]) => key === state.board)?.[1] ?? "";
    count.prepend(node("span", boardLabel + " · ", "quiet"));
  }
  $("emptyState").hidden = matching.length > 0;
  $("emptyReset").hidden = state.batches.length === 0;
  $("emptyPending").hidden = true;
  if (!matching.length) {
    if (!state.batches.length) {
      $("emptyTitle").textContent = "第一批招聘信息，核验后见";
      $("emptyMessage").textContent =
        "目前尚未收录正式招聘批次。企业入口、适用届别和时间核对完成后，会在这里公开";
    } else if (f.status === "active" && !counts.active && pendingTotal) {
      // 有效清单归零时说清是核验期已过，而不是没有岗位
      $("emptyTitle").textContent = "当前没有处于有效核验期的机会";
      $("emptyMessage").textContent =
        "资料都在，只是核验日期超过了 " +
        state.data.meta.staleAfterDays +
        " 天。可以先看待复核资料，详情里有官方入口，确认开放后再投";
      $("emptyPending").hidden = false;
    } else if (state.board !== "all") {
      $("emptyTitle").textContent = "这个视图里还没有记录";
      $("emptyMessage").textContent =
        "在卡片或详情里给批次标记投递状态，就会出现在这里；记录只存在这台设备上";
    } else {
      $("emptyTitle").textContent = "没有符合条件的机会";
      $("emptyMessage").textContent =
        "试试放宽城市、届别或招聘状态，也可以清空筛选查看全部清单";
    }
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
  actionList.append(batchButton(batch, "查看详情", "text-button"), statusControl(batch));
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
  bottom.append(time, statusControl(batch), externalLink(batch.applyUrl, "官方投递", "apply-link"));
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
// 老版 iOS Safari 没有 <dialog> 的 showModal，用固定定位的降级方案
function openBatchDialog() {
  const dialog = $("batchDialog");
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
    return;
  }
  dialog.setAttribute("open", "");
  dialog.classList.add("fallback");
  document.body.classList.add("dialog-open");
}
function closeBatchDialog() {
  const dialog = $("batchDialog");
  if (typeof dialog.close === "function") {
    dialog.close();
    return;
  }
  dialog.removeAttribute("open");
  dialog.classList.remove("fallback");
  document.body.classList.remove("dialog-open");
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
  content.append(dl, myApplicationSection(batch), node("h3", "信息来源"));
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
  openBatchDialog();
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

// 投递看板：Tab、状态、备份、日历导出都只改本机数据
$("trackerTabs").addEventListener("click", (event) => {
  const target = event.target.closest("[data-board]");
  if (!target || !state.data) return;
  state.board = target.dataset.board;
  state.page = 1;
  render();
});
$("exportIcs").addEventListener("click", exportDeadlines);
$("exportBackup").addEventListener("click", exportBackup);
$("cloudToggle").addEventListener("click", () => {
  const panel = $("cloudPanel");
  panel.hidden = !panel.hidden;
  $("cloudToggle").setAttribute("aria-expanded", String(!panel.hidden));
});
$("cloudGenerate").addEventListener("click", () => void cloudGenerate());
$("cloudPush").addEventListener("click", () => void cloudPush());
$("cloudPull").addEventListener("click", () => void cloudPull());
$("syncCode").addEventListener("change", (event) => {
  const code = String(event.target.value || "").trim().toUpperCase();
  event.target.value = code;
  setSyncCode(code);
});
$("importBackup").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) await importBackup(file);
});
document.addEventListener("change", (event) => {
  const select = event.target.closest?.("[data-status-for]");
  if (select && state.data) setStatus(select.dataset.statusFor, select.value);
});
$("batchDialog").addEventListener("click", (event) => {
  const save = event.target.closest("[data-save-for]");
  if (!save || !state.data) return;
  const section = save.closest(".my-application");
  const status = section?.querySelector("[data-status-for]")?.value;
  const note = section?.querySelector("[data-note-for]")?.value ?? "";
  setStatus(save.dataset.saveFor, status, note);
});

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
$("emptyPending").addEventListener("click", () => {
  if (!state.data) return;
  state.filters.status = "pending";
  changeFilters();
});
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
$("closeDialog").addEventListener("click", closeBatchDialog);
$("batchDialog").addEventListener("close", () => {
  if (detailTrigger?.isConnected) detailTrigger.focus();
});
// 回到前台、或从 iOS 的页面缓存恢复时，若还没拿到数据就自动重试
function retryIfEmpty() {
  if (!state.data && !loading) loadData(1);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) retryIfEmpty();
});
window.addEventListener("pageshow", retryIfEmpty);
window.addEventListener("focus", retryIfEmpty);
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
state.store = loadStore();
loadData();
