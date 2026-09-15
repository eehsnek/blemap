/**
 * Community vs Archive Steward login matching.
 * Each sign-in form only opens its own workspace.
 */

export const AUTH_HINTS = {
  stewardOnCommunity: "steward-on-community",
  communityOnSteward: "community-on-steward",
};

export const AUTH_MESSAGES = {
  stewardOnCommunity:
    "This account is an Archive Steward. Use Archive Steward sign-in for the ops desk.",
  communityOnSteward:
    "This is a community account. Use Community sign-in, not the Archive Steward desk.",
};

/**
 * @param {{ intended: "community" | "steward", isAdmin?: boolean }} opts
 * @returns {{ ok: true, workspace: "community" | "steward" } | { ok: false, hint: string, message: string, redirect: "community" | "steward" }}
 */
export function matchLoginWorkspace({ intended, isAdmin }) {
  const admin = Boolean(isAdmin);
  if (intended === "steward") {
    if (admin) return { ok: true, workspace: "steward" };
    return {
      ok: false,
      hint: AUTH_HINTS.communityOnSteward,
      message: AUTH_MESSAGES.communityOnSteward,
      redirect: "community",
    };
  }
  if (admin) {
    return {
      ok: false,
      hint: AUTH_HINTS.stewardOnCommunity,
      message: AUTH_MESSAGES.stewardOnCommunity,
      redirect: "steward",
    };
  }
  return { ok: true, workspace: "community" };
}
