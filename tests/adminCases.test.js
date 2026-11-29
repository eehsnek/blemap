import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDeskFilter,
  caseNeedsDesk,
  casePriority,
  filterCases,
  sortCases,
  searchCases,
  summarizeCases,
  pickAdminEdits,
  normalizeAdminReason,
} from "../backend/lib/adminCases.js";
import { createMemoryStore } from "../backend/store/memoryStore.js";

const FIXTURE = [
  {
    id: "1",
    status: "pending",
    source: "hackernews",
    domain: "tech",
    topic: "Slow CI",
    summary: "Builds take forever",
    claimed_by: null,
  },
  {
    id: "2",
    status: "pending",
    source: "user",
    domain: "law",
    topic: "Deposit dispute",
    summary: "Landlord withheld deposit",
    claimed_by: null,
  },
  {
    id: "3",
    status: "published",
    source: "user",
    domain: "general",
    topic: "Noise complaint",
    summary: "Neighbors",
    claimed_by: "u1",
  },
  {
    id: "4",
    status: "archived",
    source: "reddit",
    domain: "medicine",
    topic: "Spam",
    summary: "junk",
    claimed_by: null,
  },
  {
    id: "5",
    status: "pending",
    source: "hackernews",
    domain: "civic",
    topic: "Unsorted HN thread",
    summary: "generic civic scrape",
    claimed_by: null,
  },
];

test("summarizeCases counts steward pulse buckets", () => {
  const s = summarizeCases(FIXTURE);
  assert.equal(s.total, 5);
  assert.equal(s.pending, 3);
  assert.equal(s.published, 1);
  assert.equal(s.archived, 1);
  assert.equal(s.claimed, 1);
  assert.equal(s.pursued, 1);
  assert.equal(s.scrapePending, 2);
  assert.equal(s.sensitive, 1);
  assert.ok(s.needsDesk >= 1);
});

test("filterCases supports steward tabs", () => {
  assert.equal(filterCases(FIXTURE, "pending").length, 3);
  assert.equal(filterCases(FIXTURE, "scrape")[0].id, "1");
  assert.equal(filterCases(FIXTURE, "sensitive").length, 1);
  assert.equal(filterCases(FIXTURE, "claimed")[0].id, "3");
  assert.equal(filterCases(FIXTURE, "pursued")[0].id, "3");
  assert.equal(filterCases(FIXTURE, "hidden")[0].id, "4");
  assert.equal(filterCases(FIXTURE, "flagged").length, 0);
  assert.equal(filterCases(FIXTURE, "all").length, 5);
  assert.ok(filterCases(FIXTURE, "desk").some((c) => c.id === "5"));
  assert.equal(caseNeedsDesk(FIXTURE[4]), true);
});

test("searchCases matches topic and domain", () => {
  assert.equal(searchCases(FIXTURE, "deposit").length, 1);
  assert.equal(searchCases(FIXTURE, "law")[0].id, "2");
  assert.equal(searchCases(FIXTURE, "").length, 5);
});

test("applyDeskFilter includes secondary desk", () => {
  const rows = [
    { id: "a", domain: "housing", domain_secondary: "law" },
    { id: "b", domain: "tech" },
  ];
  assert.equal(applyDeskFilter(rows, "law")[0].id, "a");
  assert.equal(applyDeskFilter(rows, "tech")[0].id, "b");
});

test("casePriority and sortCases surface urgent moderation work first", () => {
  const rows = [
    {
      id: "published-claimed",
      status: "published",
      claimed_by: "u1",
      domain: "general",
      source: "user",
      created_at: "2026-08-21T00:00:00.000Z",
      gap_score: 10,
    },
    {
      id: "pending-user",
      status: "pending",
      claimed_by: null,
      domain: "general",
      source: "user",
      created_at: "2026-08-20T00:00:00.000Z",
      gap_score: 20,
    },
    {
      id: "flagged",
      status: "published",
      flagged: true,
      claimed_by: null,
      domain: "general",
      source: "user",
      created_at: "2026-08-19T00:00:00.000Z",
      gap_score: 5,
    },
  ];
  assert.equal(casePriority(rows[2]).label, "Flagged");
  assert.deepEqual(sortCases(rows, "priority").map((c) => c.id), [
    "flagged",
    "pending-user",
    "published-claimed",
  ]);
  assert.equal(sortCases(rows, "newest")[0].id, "published-claimed");
});

test("pickAdminEdits and reason helpers", () => {
  const ok = pickAdminEdits({ topic: "Fixed title", domain: "Law" });
  assert.equal(ok.patch.topic, "Fixed title");
  assert.equal(ok.patch.domain, "law");
  assert.ok(ok.patch.desk_classified_at);
  const medicine = pickAdminEdits({
    domain: "medicine",
    domain_secondary: "law",
    discipline: "clinical-safety",
  });
  assert.equal(medicine.patch.domain, "health");
  assert.equal(medicine.patch.domain_secondary, "law");
  assert.equal(medicine.patch.discipline, "clinical-safety");
  assert.ok(medicine.patch.desk_classified_at);
  assert.equal(pickAdminEdits({ domain: "not-a-desk" }).error, "Unknown desk");
  assert.equal(pickAdminEdits({ topic: "  " }).error, "topic cannot be empty");
  assert.equal(normalizeAdminReason("  hello   world  "), "hello world");
});

test("adminPatch merge unaccept and reason metadata", async () => {
  const store = createMemoryStore();
  const list = await store.adminListModeration();
  const a = list[0];
  const b = list[1];
  assert.ok(a && b);

  const patched = await store.adminPatch(
    a.id,
    "admin-1",
    { topic: "Repaired topic", summary: "Clearer summary" },
    "help validators"
  );
  assert.equal(patched.case.topic, "Repaired topic");

  const published = await store.adminPublish(a.id, "admin-1", "demo unblock");
  assert.equal(published.case.status, "published");
  const events = await store.getCaseEvents(a.id);
  assert.ok(events.some((e) => e.metadata?.reason === "demo unblock"));

  const flagged = await store.adminFlag(a.id, "admin-1", "needs review");
  assert.equal(flagged.case.flagged, true);
  const matrix = await store.listMatrixCases();
  assert.ok(!matrix.some((c) => c.id === a.id));
  await store.adminUnflag(a.id, "admin-1");

  const merged = await store.adminMerge(b.id, a.id, "admin-1", "duplicate noise");
  assert.equal(merged.case.id, a.id);
  assert.equal(merged.archived.status, "archived");
  assert.ok(merged.case.pain_count >= a.pain_count);

  await store.toggleClaim(a.id, "claimer-1");
  const solve = await store.addSolve(
    a.id,
    "claimer-1",
    "Here is a concrete remediation path that addresses the reported problem with clear steps."
  );
  assert.ok(!solve.error, solve.error);
  await store.acceptSolve(solve.solve.id, "claimer-1");
  const reopened = await store.adminUnacceptSolve(
    solve.solve.id,
    "admin-1",
    "bad solution"
  );
  assert.equal(reopened.solve.accepted, false);
  assert.notEqual(reopened.case.lifecycle_state, "green");
});
