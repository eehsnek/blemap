import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeOpinion, isOrgAlreadyServed } from "../backend/lib/opinions.js";

test("normalizeOpinion requires affiliation and a real paragraph", () => {
  const short = normalizeOpinion({ solve_text: "too short", affiliation_org: "Acme" });
  assert.equal(short.status, 400);
  const noAff = normalizeOpinion({
    solve_text: "This market is already served by three incumbents with nationwide coverage.",
  });
  assert.equal(noAff.status, 400);
  const ok = normalizeOpinion({
    solve_text: "This market is already served by three incumbents with nationwide coverage.",
    affiliation_org: "Acme LLP",
    affiliation_title: "Partner",
    stance: "already_served",
    capacity: "org",
  });
  assert.equal(ok.stance, "already_served");
  assert.equal(ok.capacity, "org");
});

test("isOrgAlreadyServed requires org capacity and org name", () => {
  assert.equal(
    isOrgAlreadyServed({
      stance: "already_served",
      capacity: "org",
      affiliation_org: "Acme",
    }),
    true
  );
  assert.equal(
    isOrgAlreadyServed({
      stance: "already_served",
      capacity: "personal",
      affiliation_org: "Acme",
    }),
    false
  );
});
