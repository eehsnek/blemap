import { 
  createReport, 
  getPendingReports as getPendingReportsRepo,
  resolveReport as resolveReportRepo,
  hasUserAlreadyReported
} from "../repositories/reportRepository.js";

const VALID_TARGETS = ["case", "submission", "user"];
const VALID_REASONS = ["spam", "inappropriate", "harassment", "other"];
const VALID_RESOLUTIONS = ["resolved", "dismissed"];
const VALID_DECISIONS = ["removed", "flagged", "no_action"];

export async function submitReport({ reporterId, targetType, targetId, reason }) {
  if (!VALID_TARGETS.includes(targetType)) {
    const err = new Error(`Invalid target type. Allowed: ${VALID_TARGETS.join(", ")}`);
    err.status = 400;
    throw err;
  }
  if (!VALID_REASONS.includes(reason)) {
    const err = new Error(`Invalid reason. Allowed: ${VALID_REASONS.join(", ")}`);
    err.status = 400;
    throw err;
  }

  const alreadyReported = await hasUserAlreadyReported(reporterId, targetType, targetId);
  if (alreadyReported) {
    const err = new Error("You have already reported this item.");
    err.status = 409; // Conflict
    throw err;
  }

  return await createReport({ reporterId, targetType, targetId, reason });
}

export async function fetchPendingReports() {
  return await getPendingReportsRepo();
}

export async function resolveReport({ reportId, reviewerId, status, decision }) {
  if (!VALID_RESOLUTIONS.includes(status)) {
    const err = new Error(`Invalid status. Allowed: ${VALID_RESOLUTIONS.join(", ")}`);
    err.status = 400;
    throw err;
  }
  if (!VALID_DECISIONS.includes(decision)) {
    const err = new Error(`Invalid decision. Allowed: ${VALID_DECISIONS.join(", ")}`);
    err.status = 400;
    throw err;
  }

  return await resolveReportRepo({ reportId, reviewerId, status, decision });
}