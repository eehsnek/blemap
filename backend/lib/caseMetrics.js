/** @typedef {import('./types.js').CaseRecord} CaseRecord */

import {
  canonicalDomain,
  deskLine,
  domainLabel,
  sensitiveDomain,
} from "../../shared/taxonomy.js";
import { caseNeedsDesk } from "./adminCases.js";
import {
  closesInMarketCoverage,
  effectiveOpinionStatus,
  orgNoteIsCheckable,
  verificationKey,
} from "./expertise.js";

export const DISCLAIMER =
  "Expert notes are not professional advice. Always consult a licensed professional.";

export const CONFIRMATIONS_REQUIRED = Number(
  process.env.CONFIRMATIONS_REQUIRED || 5
);

/**
 * Gap score: high pain + no credible in-market coverage.
 * Expert opinions do not close the gap; an org "already served" brief does.
 */
export function computeGapScore(caseRow) {
  const pain = Number(caseRow.pain_count ?? 0);
  const painNorm = Math.min(pain / 20, 1);
  const servedPenalty = caseRow.has_solution ? 0.55 : 0;
  return Math.round(Math.max(0, (painNorm * 0.7 + (1 - servedPenalty) * 0.3) * 100));
}

export function computePainLevel(caseRow, maxPain = 20) {
  const pain = Number(caseRow.pain_count ?? 0);
  return Math.min(pain / maxPain, 1);
}

export function computeHasSolution(caseRow, solves = []) {
  if (caseRow.lifecycle_state === "green") return true;
  return (solves || []).some((s) => closesInMarketCoverage(s, caseRow));
}

/**
 * 0–1 in-market coverage for the Matrix X axis.
 * Opinion count does not move this; verified org "already served" does.
 */
export function computeCoverage(caseRow, solves = []) {
  if (computeHasSolution(caseRow, solves)) return 0.92;
  const orgNotes = (solves || []).filter(orgNoteIsCheckable).length;
  if (orgNotes > 0) return Math.min(0.28 + orgNotes * 0.07, 0.48);
  return 0.12;
}

function withLiveExpertise(solves, caseRow, verifications) {
  if (!verifications) return solves || [];
  const desk = canonicalDomain(caseRow.domain) || "";
  return (solves || []).map((s) => ({
    ...s,
    expertise_status: effectiveOpinionStatus(
      s,
      verifications.get(verificationKey(s.user_id, s.affiliation_org, desk))
    ),
  }));
}

/** Cluster mass for bubble size: sources + watches + muted pain. */
export function clusterMass(caseRow) {
  const sources = Array.isArray(caseRow.permalinks)
    ? Math.max(caseRow.permalinks.length, 1)
    : 1;
  const watches = Number(caseRow.watch_count ?? 0);
  const pain = Number(caseRow.pain_count ?? 0);
  return sources + watches + Math.min(pain / 4, 3);
}

export function matrixQuadrant(caseRow) {
  const painHigh = computePainLevel(caseRow) >= 0.4;
  const hasSolution = computeHasSolution(caseRow, caseRow.solves);
  if (painHigh && !hasSolution) return "urgent_gap";
  if (painHigh && hasSolution) return "painful_solved";
  if (!painHigh && hasSolution) return "saturated";
  return "hidden_gem";
}

/**
 * @param {CaseRecord} row
 * @param {{ solves?: unknown[], maxPain?: number }} [opts]
 */
export function enrichCase(row, opts = {}) {
  const solves = withLiveExpertise(
    opts.solves ?? row.solves ?? [],
    row,
    opts.verifications
  );
  const has_solution = computeHasSolution(row, solves);
  const pain_level = computePainLevel(row, opts.maxPain);
  const gap_score = computeGapScore({ ...row, has_solution });
  const coverage = computeCoverage({ ...row, has_solution }, solves);
  const cluster_mass = clusterMass(row);
  const quadrant = matrixQuadrant({ ...row, has_solution, solves });
  const needs_disclaimer =
    sensitiveDomain(row.domain) || sensitiveDomain(row.domain_secondary);
  const needs_desk = caseNeedsDesk(row);

  return {
    ...row,
    domain: canonicalDomain(row.domain) || row.domain || "civic",
    domain_label: domainLabel(row.domain),
    desk_line: deskLine(row),
    solves,
    has_solution,
    pain_level,
    coverage,
    cluster_mass,
    gap_score,
    matrix_quadrant: quadrant,
    needs_desk,
    needs_disclaimer,
    disclaimer: needs_disclaimer ? DISCLAIMER : null,
    confirmations_required: CONFIRMATIONS_REQUIRED,
    publish_progress: Math.min(
      100,
      Math.round(
        ((row.confirmation_count ?? 0) / CONFIRMATIONS_REQUIRED) * 100
      )
    ),
  };
}

/** Public API must not leak verbatim paste or embedding vectors (Req 3). */
export function stripSensitiveCaseFields(row) {
  if (!row || typeof row !== "object") return row;
  const { raw_input, embedding, ...rest } = row;
  return rest;
}

export function stripSensitivePayload(payload) {
  if (Array.isArray(payload)) return payload.map(stripSensitiveCaseFields);
  if (payload?.case) {
    return { ...payload, case: stripSensitiveCaseFields(payload.case) };
  }
  return stripSensitiveCaseFields(payload);
}
