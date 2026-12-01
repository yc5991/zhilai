// 个人投递看板的纯逻辑层：不碰 DOM、不碰 localStorage，方便单测。
// 存储格式带版本号，导入导出都走同一套归一化，坏数据直接丢弃而不是抛错。

export const STORAGE_KEY = "zhilai.applications.v1";
export const SCHEMA_VERSION = 1;
export const NOTE_MAX = 200;

export const APPLICATION_STATUSES = {
  untracked: "未投",
  saved: "收藏",
  applied: "已投",
  written: "笔试",
  interview: "面试",
  offer: "OC",
  closed: "结束",
};

// 看板 Tab 的顺序：先看全部与个人视图，再按推进阶段走
export const BOARD_TABS = [
  ["all", "全部"],
  ["mine", "我的投递"],
  ["saved", "收藏"],
  ["applied", "已投"],
  ["written", "笔试"],
  ["interview", "面试"],
  ["offer", "OC"],
  ["closed", "结束"],
];

export const TRACKED_STATUSES = [
  "saved",
  "applied",
  "written",
  "interview",
  "offer",
  "closed",
];

// 已投含后续阶段：投出去就算数；推进中只看笔试/面试；OC 单独统计
const SUBMITTED = ["applied", "written", "interview", "offer"];
const PROGRESSING = ["written", "interview"];

export function isApplicationStatus(value) {
  return Object.prototype.hasOwnProperty.call(APPLICATION_STATUSES, value);
}

export function isTracked(status) {
  return TRACKED_STATUSES.includes(status);
}

export function emptyStore() {
  return { version: SCHEMA_VERSION, updatedAt: null, records: {} };
}

// 批次 id 来自数据集，只接受安全字符，防止导入文件把奇怪键写进对象
export function validBatchId(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value);
}

export function normalizeNote(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NOTE_MAX);
}

export function normalizeRecord(input, now = new Date()) {
  if (!input || typeof input !== "object") return null;
  const status = isApplicationStatus(input.status) ? input.status : "untracked";
  const note = normalizeNote(input.note);
  const updatedAt =
    typeof input.updatedAt === "string" && !Number.isNaN(Date.parse(input.updatedAt))
      ? new Date(input.updatedAt).toISOString()
      : now.toISOString();
  // 未投且没备注的记录没有信息量，不占存储
  if (status === "untracked" && !note) return null;
  return { status, note, updatedAt };
}

// 接受 localStorage 原始字符串或已解析对象；任何异常都退回空看板
export function normalizeStore(raw, now = new Date()) {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return emptyStore();
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyStore();
  const source = value.records && typeof value.records === "object" ? value.records : {};
  const records = {};
  for (const [batchId, record] of Object.entries(source)) {
    if (!validBatchId(batchId)) continue;
    const normalized = normalizeRecord(record, now);
    if (normalized) records[batchId] = normalized;
  }
  return {
    version: SCHEMA_VERSION,
    updatedAt:
      typeof value.updatedAt === "string" && !Number.isNaN(Date.parse(value.updatedAt))
        ? new Date(value.updatedAt).toISOString()
        : null,
    records,
  };
}

export function getRecord(store, batchId) {
  if (!store || !validBatchId(batchId)) return { status: "untracked", note: "", updatedAt: null };
  return store.records[batchId] ?? { status: "untracked", note: "", updatedAt: null };
}

export function statusOfBatch(store, batchId) {
  return getRecord(store, batchId).status;
}

// 不可变更新：返回新 store，方便直接替换引用后重渲染
export function upsertRecord(store, batchId, patch, now = new Date()) {
  if (!validBatchId(batchId)) throw new Error("批次 ID 不合法");
  const current = getRecord(store, batchId);
  const merged = normalizeRecord(
    {
      status: patch.status ?? current.status,
      note: patch.note ?? current.note,
      updatedAt: now,
    },
    now,
  );
  const records = { ...store.records };
  if (merged) records[batchId] = merged;
  else delete records[batchId];
  return { version: SCHEMA_VERSION, updatedAt: now.toISOString(), records };
}

export function removeRecord(store, batchId) {
  if (!validBatchId(batchId) || !store.records[batchId]) return store;
  const records = { ...store.records };
  delete records[batchId];
  return { ...store, updatedAt: new Date().toISOString(), records };
}

export function summarize(store) {
  const counts = Object.fromEntries(TRACKED_STATUSES.map((s) => [s, 0]));
  let tracked = 0;
  for (const record of Object.values(store?.records ?? {})) {
    if (!isTracked(record.status)) continue;
    counts[record.status] += 1;
    tracked += 1;
  }
  const submitted = SUBMITTED.reduce((n, s) => n + counts[s], 0);
  const progressing = PROGRESSING.reduce((n, s) => n + counts[s], 0);
  // 在投＝已投出去且尚未结束（含笔试/面试/OC）；已结束单独统计，避免标「结束」后总数倒退
  const active = counts.applied + counts.written + counts.interview + counts.offer;
  return {
    ...counts,
    tracked,
    submitted,
    progressing,
    active,
    closed: counts.closed,
    offer: counts.offer,
  };
}

// 看板筛选：all / mine（所有已跟踪） / 具体阶段
export function matchesBoard(store, batchId, tab) {
  if (!tab || tab === "all") return true;
  const status = statusOfBatch(store, batchId);
  if (tab === "mine") return isTracked(status);
  return status === tab;
}

export function exportPayload(store, meta = {}, now = new Date()) {
  return {
    app: "zhilai",
    kind: "applications",
    version: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    datasetVersion: meta.datasetVersion ?? null,
    records: Object.entries(store?.records ?? {})
      .map(([batchId, record]) => ({
        batchId,
        status: record.status,
        note: record.note,
        updatedAt: record.updatedAt,
      }))
      .sort((a, b) => a.batchId.localeCompare(b.batchId)),
  };
}

export function exportJson(store, meta = {}, now = new Date()) {
  return JSON.stringify(exportPayload(store, meta, now), null, 2) + "\n";
}

// 导入：兼容备份文件与手写对象；未知字段忽略，非法记录计数后丢弃
export function importPayload(input, now = new Date()) {
  let payload = input;
  if (typeof input === "string") {
    try {
      payload = JSON.parse(input);
    } catch {
      throw new Error("备份文件不是有效的 JSON");
    }
  }
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.records))
    throw new Error("备份文件缺少 records 数组");
  const records = {};
  let imported = 0;
  let skipped = 0;
  for (const row of payload.records) {
    const batchId = row && (row.batchId ?? row.id);
    if (!validBatchId(batchId)) {
      skipped += 1;
      continue;
    }
    const record = normalizeRecord(row, now);
    if (!record) {
      skipped += 1;
      continue;
    }
    records[batchId] = record;
    imported += 1;
  }
  return {
    store: { version: SCHEMA_VERSION, updatedAt: now.toISOString(), records },
    imported,
    skipped,
  };
}
