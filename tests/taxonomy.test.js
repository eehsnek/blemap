import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalDomain,
  domainLabel,
  classifyProblem,
  caseMatchesDesk,
  groupCasesByDomain,
  deskLine,
} from "../shared/taxonomy.js";

test("aliases collapse to canonical desks", () => {
  assert.equal(canonicalDomain("medicine"), "health");
  assert.equal(canonicalDomain("general"), "civic");
  assert.equal(domainLabel("law"), "Law");
  assert.equal(domainLabel("housing"), "Housing & property");
});

test("landlord problems land on Housing with Law as secondary", () => {
  const hit = classifyProblem(
    "My landlord withheld the security deposit for three months."
  );
  assert.equal(hit.domain, "housing");
  assert.equal(hit.domain_secondary, "law");
  assert.equal(hit.discipline, "tenancy");
});

test("caseMatchesDesk includes secondary domain", () => {
  const row = { domain: "housing", domain_secondary: "law" };
  assert.equal(caseMatchesDesk(row, "law"), true);
  assert.equal(caseMatchesDesk(row, "health"), false);
  assert.equal(caseMatchesDesk(row, ""), true);
});

test("groupCasesByDomain uses human labels and skips empty desks", () => {
  const groups = groupCasesByDomain([
    { domain: "law", topic: "A" },
    { domain: "medicine", topic: "B" },
    { domain: "law", topic: "C" },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.id, g.label, g.cases.length]),
    [
      ["law", "Law", 2],
      ["health", "Health", 1],
    ]
  );
});

test("deskLine is scannable", () => {
  assert.equal(
    deskLine({ domain: "housing", discipline: "tenancy", domain_secondary: "law" }),
    "Housing & property · Tenancy & deposits · Law"
  );
});
