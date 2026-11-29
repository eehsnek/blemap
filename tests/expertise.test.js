import { test } from "node:test";
import assert from "node:assert/strict";
import {
  domainMatchesOrg,
  emailDomain,
  resolveExpertiseStatus,
  closesInMarketCoverage,
  stampOpinionExpertise,
  XP_CHECKABLE,
  XP_CONFIRMED,
  XP_UNVERIFIED,
  XP_REJECTED,
} from "../backend/lib/expertise.js";

test("email domain and org slug matching", () => {
  assert.equal(emailDomain("Pat@AcmePay.com"), "acmepay.com");
  assert.equal(domainMatchesOrg("acmepay.com", "Acme Pay"), true);
  assert.equal(domainMatchesOrg("gmail.com", "Acme Pay"), false);
  assert.equal(domainMatchesOrg("acmepay.com", "Unrelated LLC"), false);
});

test("checkable requires work email and a public URL", () => {
  assert.equal(
    resolveExpertiseStatus({
      email: "p@acmepay.com",
      organization: "Acme Pay",
      public_profile_url: "https://linkedin.com/in/p",
    }),
    XP_CHECKABLE
  );
  assert.equal(
    resolveExpertiseStatus({
      email: "p@acmepay.com",
      organization: "Acme Pay",
    }),
    XP_UNVERIFIED
  );
  assert.equal(
    resolveExpertiseStatus({
      email: "p@gmail.com",
      organization: "Acme Pay",
      public_profile_url: "https://linkedin.com/in/p",
    }),
    XP_UNVERIFIED
  );
});

test("steward confirmed and rejected win", () => {
  assert.equal(
    resolveExpertiseStatus({
      email: "p@gmail.com",
      organization: "Acme",
      verification: { status: XP_CONFIRMED },
    }),
    XP_CONFIRMED
  );
  assert.equal(
    resolveExpertiseStatus({
      email: "p@acmepay.com",
      organization: "Acme Pay",
      public_profile_url: "https://x.com/p",
      verification: { status: XP_REJECTED },
    }),
    XP_REJECTED
  );
});

test("unverified org already-served does not close coverage", () => {
  const note = {
    stance: "already_served",
    capacity: "org",
    affiliation_org: "Acme",
    expertise_status: XP_UNVERIFIED,
  };
  assert.equal(closesInMarketCoverage(note, { domain: "finance" }), false);
  assert.equal(
    closesInMarketCoverage(
      { ...note, expertise_status: XP_CHECKABLE },
      { domain: "finance" }
    ),
    true
  );
  assert.equal(
    closesInMarketCoverage(
      { ...note, expertise_status: XP_CHECKABLE },
      { domain: "law" }
    ),
    false
  );
  assert.equal(
    closesInMarketCoverage(
      { ...note, expertise_status: XP_CONFIRMED },
      { domain: "law" }
    ),
    true
  );
});

test("stampOpinionExpertise uses affiliation org", () => {
  const status = stampOpinionExpertise(
    { affiliation_org: "Acme Pay", profile_url: "https://acmepay.com/team" },
    { email: "cfo@acmepay.com" }
  );
  assert.equal(status, XP_CHECKABLE);
});
