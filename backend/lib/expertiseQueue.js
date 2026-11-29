import { canonicalDomain } from "../../shared/taxonomy.js";
import {
  effectiveOpinionStatus,
  resolveExpertiseStatus,
  verificationKey,
} from "./expertise.js";

/**
 * Group org-capacity opinions into steward confirm/reject rows (org + desk).
 */
export function groupExpertiseClaims({
  solves = [],
  casesById = new Map(),
  profilesById = new Map(),
  emailsById = new Map(),
  verifications = new Map(),
} = {}) {
  const groups = new Map();
  for (const s of solves) {
    if (s.capacity !== "org" || !String(s.affiliation_org || "").trim()) continue;
    const c = casesById.get(s.case_id) || {};
    const desk = canonicalDomain(c.domain) || "";
    const org = String(s.affiliation_org).trim();
    const key = verificationKey(s.user_id, org, desk);
    const profile = profilesById.get(s.user_id) || {};
    const verification = verifications.get(key);
    const stamped =
      s.expertise_status ||
      resolveExpertiseStatus({
        email: emailsById.get(s.user_id),
        organization: org,
        public_profile_url: s.profile_url || profile.public_profile_url,
        verification,
      });
    const status = effectiveOpinionStatus(
      { expertise_status: stamped },
      verification
    );
    const cur = groups.get(key) || {
      key,
      user_id: s.user_id,
      organization: org,
      desk,
      email: emailsById.get(s.user_id) || null,
      title: s.affiliation_title || profile.title || null,
      public_profile_url: s.profile_url || profile.public_profile_url || null,
      status,
      opinions: 0,
      already_served: 0,
      topics: [],
      latest_at: null,
    };
    cur.opinions += 1;
    if (s.stance === "already_served") cur.already_served += 1;
    if (c.topic && !cur.topics.includes(c.topic) && cur.topics.length < 3) {
      cur.topics.push(c.topic);
    }
    const at = s.created_at || null;
    if (!cur.latest_at || String(at || "") > String(cur.latest_at)) {
      cur.latest_at = at;
      cur.status = status;
    }
    groups.set(key, cur);
  }
  const order = { unverified: 0, checkable: 1, rejected: 2, confirmed: 3 };
  return [...groups.values()].sort(
    (a, b) =>
      (order[a.status] ?? 9) - (order[b.status] ?? 9) ||
      b.already_served - a.already_served ||
      b.opinions - a.opinions
  );
}
