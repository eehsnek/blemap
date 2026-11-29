import { test } from "node:test";
import assert from "node:assert/strict";
import { groupExpertiseClaims } from "../backend/lib/expertiseQueue.js";
import { createMemoryStore } from "../backend/store/memoryStore.js";
import { computeHasSolution } from "../backend/lib/caseMetrics.js";

test("groupExpertiseClaims keys org plus desk", () => {
  const claims = groupExpertiseClaims({
    solves: [
      {
        user_id: "u1",
        case_id: "c1",
        capacity: "org",
        affiliation_org: "Acme Pay",
        stance: "already_served",
        expertise_status: "checkable",
      },
      {
        user_id: "u1",
        case_id: "c2",
        capacity: "org",
        affiliation_org: "Acme Pay",
        stance: "context",
        expertise_status: "checkable",
      },
    ],
    casesById: new Map([
      ["c1", { id: "c1", topic: "Fees", domain: "finance" }],
      ["c2", { id: "c2", topic: "Payroll", domain: "finance" }],
    ]),
  });
  assert.equal(claims.length, 1);
  assert.equal(claims[0].opinions, 2);
  assert.equal(claims[0].already_served, 1);
  assert.equal(claims[0].desk, "finance");
});

test("unverified org brief does not close coverage until steward confirms", async () => {
  const store = createMemoryStore();
  const list = await store.adminListModeration();
  const finance =
    list.find((c) => c.domain === "work") ||
    list.find((c) => c.lifecycle_state !== "green") ||
    list[0];
  const posted = await store.addSolve(
    finance.id,
    "expert-1",
    "We already operate a nationwide deposit-recovery product with licensed staff in every state.",
    {
      stance: "already_served",
      capacity: "org",
      affiliation_org: "Acme Pay",
      affiliation_title: "CFO",
      email: "cfo@gmail.com",
    }
  );
  assert.equal(posted.solve.expertise_status, "unverified");
  assert.equal(computeHasSolution(posted.case, posted.case.solves), false);

  await store.setExpertiseVerification("admin-1", {
    userId: "expert-1",
    organization: "Acme Pay",
    desk: finance.domain,
    status: "confirmed",
  });
  const after = await store.getCase(finance.id);
  assert.equal(
    after.solves.find((s) => s.id === posted.solve.id)?.expertise_status,
    "confirmed"
  );
  assert.equal(computeHasSolution(after, after.solves), true);
});
