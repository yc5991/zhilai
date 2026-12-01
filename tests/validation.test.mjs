import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";
import { validateDataset, readDataset } from "../scripts/validate-data.mjs";
import { todayCN } from "../lib/domain.js";
// 用系统当天日期，避免日更后核验日期晚于写死的“今天”
const options = { today: todayCN() };
test("valid isolated fixture and imported official dataset pass", async () => {
  assert.deepEqual(validateDataset(fixture(), options), []);
  assert.deepEqual(validateDataset(await readDataset(), options), []);
});
const mutations = {
  "missing organization name": (d) => delete d.organizations[0].name,
  "missing positions": (d) => delete d.companies[0].positions,
  "empty positions": (d) => (d.companies[0].positions = []),
  "blank name": (d) => (d.organizations[0].name = "  "),
  "unknown edition": (d) => (d.companies[0].editions = ["2029"]),
  "mixed unrestricted editions": (d) =>
    (d.companies[0].editions = ["2027", "unrestricted"]),
  "nonexistent date": (d) => (d.companies[0].deadline = "2026-02-30"),
  "future verification": (d) => (d.companies[0].verifiedAt = "2027-01-01"),
  "HTML verification": (d) => (d.companies[0].verifiedAt = "<b>injected</b>"),
  "malformed URL": (d) => (d.companies[0].applyUrl = "https://"),
  "javascript URL": (d) =>
    (d.companies[0].sources[0].url = "javascript:alert(1)"),
  "missing official source": (d) =>
    (d.companies[0].sources[0].sourceType = "manual"),
  "invalid group relationship": (d) => (d.organizations[0].groupId = "finance"),
  "unknown organization": (d) => (d.companies[0].organizationId = "missing"),
  "unknown industry": (d) => (d.organizations[0].industryId = "missing"),
  "duplicate batch": (d) => d.companies.push(structuredClone(d.companies[0])),
  "duplicate group": (d) => d.groups.push(structuredClone(d.groups[0])),
  "deadline before start": (d) => (d.companies[0].deadline = "2026-01-01"),
  "future source": (d) =>
    (d.companies[0].sources[0].publishedAt = "2026-12-01"),
  "conversion on full-time": (d) => (d.companies[0].conversion = "yes"),
  "unknown field rejected": (d) => (d.companies[0].invented = "no"),
  "invalid meta": (d) => (d.meta.staleAfterDays = 0),
  "invalid industry structure": (d) => delete d.industries[0].description,
  "bad top-level structure": (d) => (d.organizations = {}),
  "unconfigured default edition": (d) => (d.meta.defaultEdition = "2029"),
  "dataset older than verification": (d) => (d.meta.updatedAt = "2026-09-10"),
};
for (const [name, mutate] of Object.entries(mutations))
  test("rejects " + name, () => {
    const data = fixture();
    mutate(data);
    assert.ok(validateDataset(data, options).length > 0);
  });
test("public release requires reviewed data, candidate mode does not", () => {
  const data = fixture();
  assert.equal(validateDataset(data, options).length, 0);
  assert.ok(
    validateDataset(data, { ...options, publicRelease: true }).length > 0,
  );
});
