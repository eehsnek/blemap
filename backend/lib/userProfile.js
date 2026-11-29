import { resolveExpertiseStatus } from "./expertise.js";

function summarizeCase(c) {
  return {
    id: c.id,
    topic: c.topic,
    status: c.status,
    domain: c.domain || "civic",
    domain_label: c.domain_label || c.domain || "civic",
    desk_line: c.desk_line || c.domain || "civic",
    gap_score: c.gap_score ?? null,
    lifecycle_state: c.lifecycle_state,
    confirmation_count: c.confirmation_count ?? 0,
    confirmations_required: c.confirmations_required ?? 5,
  };
}

export function roleLabel(role, isAdmin) {
  if (isAdmin || role === "admin") return "Archive Steward";
  return "Member";
}

/**
 * Assemble the signed-in user's command-center profile.
 */
export function buildUserProfile({
  account,
  cases = [],
  confirmationIds = [],
  solves = [],
  watchedIds = [],
}) {
  const userId = account.id;
  const confSet = new Set((confirmationIds || []).map(String));
  const submitted = cases.filter((c) => String(c.submitted_by) === String(userId));
  const validated = cases.filter(
    (c) => confSet.has(String(c.id)) || c.user_confirmed
  );
  const claimed = cases.filter((c) => String(c.claimed_by) === String(userId));
  const watchSet = new Set((watchedIds || []).map(String));
  const watched = cases.filter((c) => watchSet.has(String(c.id)));
  const solvedIds = new Set(
    (solves || [])
      .filter((s) => s.accepted && String(s.user_id) === String(userId))
      .map((s) => String(s.case_id))
  );
  const solved = cases.filter(
    (c) =>
      solvedIds.has(String(c.id)) ||
      (String(c.claimed_by) === String(userId) && c.lifecycle_state === "green")
  );
  const publishedValidated = validated.filter((c) => c.status === "published");
  const consensusRate = validated.length
    ? Math.round((publishedValidated.length / validated.length) * 100)
    : null;

  const role = account.role || (account.isAdmin ? "admin" : "user");
  const isAdmin = Boolean(account.isAdmin || role === "admin");
  const username =
    account.username || account.email?.split("@")[0] || "member";

  return {
    id: userId,
    email: account.email || null,
    username,
    displayName: username,
    role,
    roleLabel: roleLabel(role, isAdmin),
    isAdmin,
    organization: account.organization || null,
    title: account.title || null,
    years_experience: account.years_experience ?? null,
    expertise_domain: account.expertise_domain || null,
    public_profile_url: account.public_profile_url || null,
    expertise_status: resolveExpertiseStatus({
      email: account.email,
      organization: account.organization,
      public_profile_url: account.public_profile_url,
      verification: account.verification,
    }),
    capabilities: [
      isAdmin ? "steward" : null,
      "validator",
      "contributor",
    ].filter(Boolean),
    stats: {
      validations: validated.length,
      solved: solved.length,
      submitted: submitted.length,
      claimed: claimed.length,
      watched: watched.length,
      opinions: (solves || []).length,
      consensusRate,
    },
    submitted: submitted.map(summarizeCase),
    validated: validated.map(summarizeCase),
    claimed: claimed.map(summarizeCase),
    watched: watched.map(summarizeCase),
    solved: solved.map(summarizeCase),
  };
}
