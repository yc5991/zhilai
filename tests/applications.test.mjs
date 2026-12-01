import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyStore,
  normalizeStore,
  upsertRecord,
  removeRecord,
  getRecord,
  summarize,
  matchesBoard,
  exportPayload,
  exportJson,
  importPayload,
  normalizeNote,
  NOTE_MAX,
  STORAGE_KEY,
} from "../lib/applications.js";

const NOW = new Date("2026-12-01T00:00:00Z");

test("空看板与未跟踪批次", () => {
  const store = emptyStore();
  assert.deepEqual(store.records, {});
  assert.equal(getRecord(store, "batch-1").status, "untracked");
  assert.equal(matchesBoard(store, "batch-1", "all"), true);
  assert.equal(matchesBoard(store, "batch-1", "mine"), false);
  assert.equal(STORAGE_KEY, "zhilai.applications.v1");
});

test("标记状态与备注会被持久化", () => {
  let store = emptyStore();
  store = upsertRecord(store, "batch-1", { status: "applied", note: "后端开发 · 内推码 AB12" }, NOW);
  assert.equal(store.records["batch-1"].status, "applied");
  assert.equal(store.records["batch-1"].note, "后端开发 · 内推码 AB12");
  assert.equal(store.records["batch-1"].updatedAt, NOW.toISOString());
  assert.equal(matchesBoard(store, "batch-1", "mine"), true);
  assert.equal(matchesBoard(store, "batch-1", "applied"), true);
  assert.equal(matchesBoard(store, "batch-1", "interview"), false);
});

test("备注压平空白并截断到上限", () => {
  assert.equal(normalizeNote("  前端\n\n  内推  "), "前端 内推");
  assert.equal(normalizeNote("x".repeat(NOTE_MAX + 50)).length, NOTE_MAX);
});

test("未投且无备注的记录会被清掉，不留空壳", () => {
  let store = emptyStore();
  store = upsertRecord(store, "batch-1", { status: "saved" }, NOW);
  store = upsertRecord(store, "batch-1", { status: "untracked" }, NOW);
  assert.equal(store.records["batch-1"], undefined);
  assert.equal(getRecord(store, "batch-1").status, "untracked");
});

test("非法批次 ID 被拒绝或不落盘", () => {
  const store = emptyStore();
  assert.throws(() => upsertRecord(store, "../etc/passwd", { status: "saved" }, NOW), /批次 ID/);
  const raw = { version: 1, records: { "../../evil": { status: "saved" }, ok_id: { status: "saved" } } };
  const normalized = normalizeStore(raw, NOW);
  assert.deepEqual(Object.keys(normalized.records), ["ok_id"]);
});

test("统计口径：已投含后续阶段，推进中只看笔试与面试", () => {
  let store = emptyStore();
  store = upsertRecord(store, "a", { status: "saved" }, NOW);
  store = upsertRecord(store, "b", { status: "applied" }, NOW);
  store = upsertRecord(store, "c", { status: "written" }, NOW);
  store = upsertRecord(store, "d", { status: "interview" }, NOW);
  store = upsertRecord(store, "e", { status: "offer" }, NOW);
  store = upsertRecord(store, "f", { status: "closed" }, NOW);
  const stats = summarize(store);
  assert.equal(stats.tracked, 6);
  assert.equal(stats.submitted, 4); // applied + written + interview + offer
  assert.equal(stats.progressing, 2); // written + interview
  assert.equal(stats.active, 4); // 在投：已投出去且未结束
  assert.equal(stats.closed, 1); // 已结束单独统计，标结束后在投数字只减不增
  assert.equal(stats.offer, 1);
  assert.equal(stats.saved, 1);
});

test("导出与导入可以往返", () => {
  let store = emptyStore();
  store = upsertRecord(store, "b", { status: "interview", note: "二面" }, NOW);
  store = upsertRecord(store, "a", { status: "saved" }, NOW);
  const payload = exportPayload(store, { datasetVersion: "2026.12" }, NOW);
  assert.equal(payload.app, "zhilai");
  assert.equal(payload.version, 1);
  assert.equal(payload.records.length, 2);
  assert.deepEqual(payload.records.map((r) => r.batchId), ["a", "b"]); // 排序稳定

  const { store: restored, imported, skipped } = importPayload(JSON.stringify(payload), NOW);
  assert.equal(imported, 2);
  assert.equal(skipped, 0);
  assert.deepEqual(restored.records["b"], store.records["b"]);
  assert.equal(exportJson(store, {}, NOW).endsWith("\n"), true);
});

test("导入兼容损坏数据与旧字段名", () => {
  const raw = JSON.stringify({
    records: [
      { id: "legacy-id", status: "applied", note: "旧格式用 id" },
      { batchId: "bad id", status: "saved" },
      { batchId: "ok", status: "nonsense" },
      null,
    ],
  });
  const { store, imported, skipped } = importPayload(raw, NOW);
  assert.equal(imported, 1); // 只有 legacy-id 是有效记录
  assert.equal(skipped, 3); // 非法 id、未知状态且无备注、null
  assert.equal(store.records["legacy-id"].status, "applied");
  assert.throws(() => importPayload("[1,2,3]", NOW), /records/);
  assert.throws(() => importPayload("{ 不是 json", NOW), /JSON/);
});

test("localStorage 里的坏数据退回空看板", () => {
  assert.deepEqual(normalizeStore("{ 坏掉的 json", NOW).records, {});
  assert.deepEqual(normalizeStore(null, NOW).records, {});
  assert.deepEqual(normalizeStore([1, 2], NOW).records, {});
});

test("删除记录是幂等的", () => {
  let store = upsertRecord(emptyStore(), "a", { status: "saved" }, NOW);
  store = removeRecord(store, "a");
  assert.deepEqual(store.records, {});
  assert.deepEqual(removeRecord(store, "a").records, {});
});
