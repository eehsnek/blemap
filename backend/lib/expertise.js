import { canonicalDomain, sensitiveDomain } from "../../shared/taxonomy.js";
import { isOrgAlreadyServed } from "./opinions.js";

export const XP_UNVERIFIED = "unverified";
export const XP_CHECKABLE = "checkable";
export const XP_CONFIRMED = "confirmed";
export const XP_REJECTED = "rejected";

const FREEMAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "mail.com",
]);

export function emailDomain(email) {
  const m = String(email || "")
    .trim()
    .toLowerCase()
    .match(/@([^@\s>]+)$/);
  return m ? m[1].replace(/^www\./, "") : null;
}

export function orgSlug(org) {
  return String(org || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");
}

export function verificationKey(userId, organization, desk) {
  return `${userId || ""}|${orgSlug(organization)}|${canonicalDomain(desk) || ""}`;
}

/** Work email host looks like the org name (not gmail). */
export function domainMatchesOrg(emailDom, org) {
  if (!emailDom || FREEMAIL.has(emailDom) || !org) return false;
  const slug = orgSlug(org);
  const host = emailDom.split(".")[0] || "";
  if (slug.length < 3 || host.length < 3) return false;
  return slug.includes(host) || host.includes(slug.slice(0, Math.min(8, slug.length)));
}

export function hasPublicProof(url) {
  return /^https?:\/\//i.test(String(url || "").trim());
}

/**
 * Live status for an org+desk claim.
 * Steward row wins; otherwise work-email + public URL is checkable.
 */
export function resolveExpertiseStatus({
  email,
  organization,
  public_profile_url,
  verification,
} = {}) {
  const rowStatus = verification?.status;
  if (rowStatus === XP_REJECTED) return XP_REJECTED;
  if (rowStatus === XP_CONFIRMED) return XP_CONFIRMED;
  const org = organization || verification?.organization;
  const url = public_profile_url || verification?.public_profile_url;
  if (domainMatchesOrg(emailDomain(email), org) && hasPublicProof(url)) {
    return XP_CHECKABLE;
  }
  return XP_UNVERIFIED;
}

export function stampOpinionExpertise(opinion, ctx = {}) {
  return resolveExpertiseStatus({
    email: ctx.email,
    organization: opinion.affiliation_org || ctx.organization,
    public_profile_url: opinion.profile_url || ctx.public_profile_url,
    verification: ctx.verification,
  });
}

/** Steward row overrides the snapshot stamped at post time. */
export function effectiveOpinionStatus(opinion = {}, verification = null) {
  if (verification?.status === XP_REJECTED) return XP_REJECTED;
  if (verification?.status === XP_CONFIRMED) return XP_CONFIRMED;
  return opinion.expertise_status || XP_UNVERIFIED;
}

/**
 * Org already-served closes coverage only when the author is checkable
 * (non-sensitive desks) or steward-confirmed (always for law/health).
 */
export function closesInMarketCoverage(opinion, caseRow = {}) {
  if (!isOrgAlreadyServed(opinion)) return false;
  const status = opinion.expertise_status || XP_UNVERIFIED;
  const sensitive =
    sensitiveDomain(caseRow.domain) ||
    sensitiveDomain(caseRow.domain_secondary) ||
    sensitiveDomain(opinion.expertise_domain);
  if (status === XP_REJECTED || status === XP_UNVERIFIED) return false;
  if (sensitive) return status === XP_CONFIRMED;
  return status === XP_CONFIRMED || status === XP_CHECKABLE;
}

export function orgNoteIsCheckable(opinion) {
  if (opinion?.capacity !== "org" || !opinion?.affiliation_org) return false;
  const status = opinion.expertise_status || XP_UNVERIFIED;
  return status === XP_CHECKABLE || status === XP_CONFIRMED;
}
