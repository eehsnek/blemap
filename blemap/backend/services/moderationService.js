import { getCaseByIdAdmin, updateCaseModeration } from "../repositories/caseRepository.js";

// The state machine from Task 2
const TRANSITIONS = {
  visible: {
    flag_for_review: { to: "under_review", requiresReason: true },
    remove:         { to: "removed",      requiresReason: true },
  },
  under_review: {
    restore: { to: "visible", requiresReason: false },
    remove:  { to: "removed", requiresReason: true },
  },
  removed: {
    restore: { to: "visible", requiresReason: false },
  },
};

// The fixed list of reasons
const ALLOWED_REASONS = ["spam", "inappropriate"];

export async function moderateCase({ caseId, action, reason, actorId }) {
  // 1. Get the current state (bypassing the removed filter)
  let existing;
  try {
    existing = await getCaseByIdAdmin(caseId);
  } catch (err) {
    const error = new Error(`Case ${caseId} not found`);
    error.status = 404;
    throw error;
  }

  // 2. Validate transition
  const allowedForCurrentState = TRANSITIONS[existing.moderation_status];
  if (!allowedForCurrentState || !allowedForCurrentState[action]) {
    const error = new Error(
      `Illegal transition: cannot ${action} a ${existing.moderation_status} case`
    );
    error.status = 409;
    throw error;
  }

  const transition = allowedForCurrentState[action];

  // 3. Validate reason
  if (transition.requiresReason) {
    if (!reason || !ALLOWED_REASONS.includes(reason)) {
      const error = new Error(
        `A valid reason is required. Allowed: ${ALLOWED_REASONS.join(", ")}`
      );
      error.status = 400;
      throw error;
    }
  }

  // 4. Execute update
  return await updateCaseModeration(
    caseId,
    transition.to,
    actorId,
    transition.requiresReason ? reason : null
  );
}