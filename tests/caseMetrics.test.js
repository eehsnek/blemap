import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeGapScore,
  computePainLevel,
  computeCoverage,
  matrixQuadrant,
  enrichCase,
  stripSensitiveCaseFields,
} from "../backend/lib/caseMetrics.js";

test("high pain with no in-market coverage yields high gap score", () => {
  const score = computeGapScore({
    pain_count: 15,
    solve_count: 8,
    has_solution: false,
  });
  assert.ok(score >= 50);
});

test("opinion count does not increase coverage", () => {
  const uncovered = computeCoverage({ lifecycle_state: "grey" }, [
    { stance: "context", capacity: "personal", solve_text: "note" },
    { stance: "underserved", capacity: "personal", solve_text: "note 2" },
  ]);
  assert.ok(uncovered < 0.2);
  const unverified = computeCoverage({ lifecycle_state: "grey" }, [
    {
      stance: "already_served",
      capacity: "org",
      affiliation_org: "Acme",
      expertise_status: "unverified",
    },
  ]);
  assert.ok(unverified < 0.2);
  const covered = computeCoverage({ lifecycle_state: "grey" }, [
    {
      stance: "already_served",
      capacity: "org",
      affiliation_org: "Acme",
      expertise_status: "checkable",
    },
  ]);
  assert.ok(covered > 0.8);
});

test("enrichCase exposes coverage and does not treat opinions as solved", () => {
  const row = enrichCase({
    id: "2",
    topic: "Gap",
    summary: "x",
    pain_count: 12,
    solve_count: 4,
    lifecycle_state: "grey",
    domain: "tech",
    status: "published",
    confirmation_count: 5,
    permalinks: ["a", "b", "c"],
    watch_count: 2,
    solves: [{ stance: "underserved", capacity: "personal", solve_text: "long enough" }],
  });
  assert.ok(row.coverage < 0.2);
  assert.equal(row.has_solution, false);
  assert.ok(row.cluster_mass >= 5);
});

test("org already-served opinion counts as coverage", () => {
  const row = enrichCase({
    id: "1",
    topic: "Fees",
    summary: "x",
    pain_count: 10,
    solve_count: 1,
    lifecycle_state: "grey",
    domain: "finance",
    status: "published",
    confirmation_count: 5,
    solves: [
      {
        stance: "already_served",
        capacity: "org",
        affiliation_org: "Acme Pay",
        expertise_status: "checkable",
        solve_text: "We already sell this.",
      },
    ],
  });
  assert.equal(row.has_solution, true);
});

test("urgent quadrant when painful and unsolved", () => {
  const q = matrixQuadrant({
    pain_count: 10,
    solve_count: 0,
    lifecycle_state: "grey",
    solves: [],
  });
  assert.equal(q, "urgent_gap");
});

test("enrichCase adds gap_score and disclaimer for law", () => {
  const row = enrichCase({
    id: "1",
    topic: "Test",
    summary: "x",
    pain_count: 5,
    solve_count: 0,
    lifecycle_state: "grey",
    domain: "law",
    status: "published",
    confirmation_count: 5,
  });
  assert.ok(row.gap_score >= 0);
  assert.ok(row.disclaimer);
});

test("stripSensitiveCaseFields removes raw_input and embedding", () => {
  const stripped = stripSensitiveCaseFields({
    id: "1",
    topic: "Public topic",
    raw_input: "secret pasted text",
    embedding: [0.1, 0.2],
  });
  assert.equal(stripped.topic, "Public topic");
  assert.equal(stripped.raw_input, undefined);
  assert.equal(stripped.embedding, undefined);
});
