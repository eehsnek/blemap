import {
  canonicalDomain,
  caseMatchesDesk,
  classifyProblem,
  deskLine,
  sensitiveDomain,
} from "../../shared/taxonomy.js";

const SCRAPE_SOURCES = new Set(["hackernews", "reddit", "ingest", "scrape"]);

export function isScrapeSource(source) {
  return SCRAPE_SOURCES.has(String(source || "").toLowerCase());
}

/** Unsorted domain, or civic firehose rows that still need an operator desk. */
export function caseNeedsDesk(caseItem = {}) {
  const raw = String(caseItem.domain || "").trim();
  const desk = canonicalDomain(raw);
  if (!desk) return true;
  if (
    desk === "civic" &&
    isScrapeSource(caseItem.source) &&
    !caseItem.desk_classified_at
  ) {
    return true;
  }
  return false;
}

export function summarizeCases(cases = []) {
  const summary = {
    total: cases.length,
    pending: 0,
    published: 0,
    archived: 0,
    claimed: 0,
    pursued: 0,
    covered: 0,
    uncovered: 0,
    scrapePending: 0,
    needsDesk: 0,
    sensitive: 0,
    flagged: 0,
    byDesk: {},
  };
  for (const c of cases) {
    if (c.status === "pending") summary.pending += 1;
    if (c.status === "published") summary.published += 1;
    if (c.status === "archived") summary.archived += 1;
    if (c.claimed_by) {
      summary.claimed += 1;
      summary.pursued += 1;
    }
    if (c.has_solution) summary.covered += 1;
    else if (c.status === "published" && !c.flagged) summary.uncovered += 1;
    if (c.flagged) summary.flagged += 1;
    const deskId = canonicalDomain(c.domain) || "unsorted";
    summary.byDesk[deskId] = (summary.byDesk[deskId] || 0) + 1;
    if (c.status === "pending" && isScrapeSource(c.source)) {
      summary.scrapePending += 1;
    }
    if (caseNeedsDesk(c)) summary.needsDesk += 1;
    if (
      (c.status === "pending" || Boolean(c.flagged)) &&
      (sensitiveDomain(c.domain) || sensitiveDomain(c.domain_secondary))
    ) {
      summary.sensitive += 1;
    }
  }
  return summary;
}

export function filterCases(cases, filter) {
  switch (filter) {
    case "pending":
      return cases.filter((c) => c.status === "pending");
    case "desk":
      return cases.filter((c) => caseNeedsDesk(c));
    case "scrape":
      return cases.filter(
        (c) =>
          c.status === "pending" &&
          isScrapeSource(c.source)
      );
    case "sensitive":
      return cases.filter(
        (c) =>
          (c.status === "pending" || Boolean(c.flagged)) &&
          (sensitiveDomain(c.domain) || sensitiveDomain(c.domain_secondary))
      );
    case "claimed":
    case "pursued":
      return cases.filter((c) => Boolean(c.claimed_by));
    case "covered":
      return cases.filter((c) => Boolean(c.has_solution));
    case "uncovered":
      return cases.filter(
        (c) =>
          c.status === "published" && !c.has_solution && !c.flagged
      );
    case "hidden":
    case "archived":
      return cases.filter((c) => c.status === "archived");
    case "published":
      return cases.filter((c) => c.status === "published");
    case "flagged":
      return cases.filter((c) => Boolean(c.flagged));
    default:
      return cases;
  }
}

export function casePriority(caseItem = {}) {
  const pending = caseItem.status === "pending";
  const archived = caseItem.status === "archived";
  const flagged = Boolean(caseItem.flagged);
  const claimed = Boolean(caseItem.claimed_by);
  const needsDesk = caseNeedsDesk(caseItem);
  const sensitive =
    sensitiveDomain(caseItem.domain) ||
    sensitiveDomain(caseItem.domain_secondary);
  const scrape = isScrapeSource(caseItem.source);
  const confirmationsRequired = Number(caseItem.confirmations_required) || 5;
  const confirmationCount = Number(caseItem.confirmation_count) || 0;
  const confirmationGap = Math.max(0, confirmationsRequired - confirmationCount);

  let score = 0;
  if (flagged) score += 1000;
  if (needsDesk) score += 900;
  if (pending) score += 700;
  if (scrape && pending) score += 120;
  if (sensitive) score += 80;
  if (claimed) score += 40;
  score += Math.min(confirmationGap, confirmationsRequired) * 8;
  if (archived) score -= 400;

  let label = "Routine";
  if (flagged) label = "Flagged";
  else if (needsDesk) label = "Needs a desk";
  else if (pending && scrape) label = "Firehose triage";
  else if (pending && sensitive) label = "Sensitive review";
  else if (pending) label = "Needs publish";
  else if (claimed) label = "Pursued follow-up";
  else if (archived) label = "Hidden";

  return { score, label };
}

export function sortCases(cases = [], sort = "priority") {
  const rows = [...cases];
  switch (String(sort || "priority").toLowerCase()) {
    case "newest":
      return rows.sort(
        (a, b) =>
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
    case "oldest":
      return rows.sort(
        (a, b) =>
          new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime()
      );
    case "gap":
      return rows.sort(
        (a, b) =>
          Number(b.gap_score || 0) - Number(a.gap_score || 0) ||
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
    case "priority":
    default:
      return rows.sort((a, b) => {
        const pa = casePriority(a);
        const pb = casePriority(b);
        return (
          pb.score - pa.score ||
          Number(b.gap_score || 0) - Number(a.gap_score || 0) ||
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        );
      });
  }
}

/** Case-insensitive topic/summary/id search for Steward desk. */
export function applyDeskFilter(cases, deskId) {
  if (!deskId) return cases;
  return cases.filter((c) => caseMatchesDesk(c, deskId));
}

export function searchCases(cases, q) {
  const term = String(q || "")
    .trim()
    .toLowerCase();
  if (!term) return cases;
  return cases.filter((c) => {
    const hay = [
      c.id,
      c.topic,
      c.summary,
      c.domain,
      c.domain_secondary,
      c.discipline,
      c.category,
      c.source,
      deskLine(c),
    ]
      .map((v) => String(v || "").toLowerCase())
      .join(" ");
    return hay.includes(term);
  });
}

export function normalizeAdminReason(reason, { max = 500 } = {}) {
  const text = String(reason || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!text) return null;
  return text.slice(0, max);
}

const EDITABLE = new Set([
  "topic",
  "summary",
  "domain",
  "domain_secondary",
  "discipline",
  "category",
  "cta_text",
]);

/** Pick allowed steward edit fields from a body. */
export function pickAdminEdits(body = {}) {
  const patch = {};
  for (const key of EDITABLE) {
    if (body[key] === undefined) continue;
    const val = String(body[key] ?? "").trim();
    if (key === "topic" && !val) {
      return { error: "topic cannot be empty", status: 400 };
    }
    if (key === "domain") {
      const id = canonicalDomain(val);
      if (!id) return { error: "Unknown desk", status: 400 };
      patch.domain = id;
      patch.desk_classified_at = new Date().toISOString();
      continue;
    }
    if (key === "domain_secondary") {
      if (!val) {
        patch.domain_secondary = null;
        continue;
      }
      const id = canonicalDomain(val);
      if (!id) return { error: "Unknown secondary desk", status: 400 };
      patch.domain_secondary = id;
      continue;
    }
    if (key === "discipline") {
      patch.discipline = val ? val.slice(0, 80) : null;
      continue;
    }
    patch[key] = val;
  }
  if (!Object.keys(patch).length) {
    return { error: "No editable fields provided", status: 400 };
  }
  return { patch };
}

export function decoratePrecase(rows = []) {
  return rows.map((r) => {
    const guess = classifyProblem(`${r.title || ""} ${r.subreddit || ""}`);
    return {
      ...r,
      predicted_desk: guess.domain,
      predicted_discipline: guess.discipline,
    };
  });
}
