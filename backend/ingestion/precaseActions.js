import { canonicalDomain, classifyProblem } from "../../shared/taxonomy.js";

export async function rejectPrecase(adapter, permalink, reason) {
  if (!permalink) return { error: "permalink required", status: 400 };
  await adapter.updatePrecase(permalink, {
    ai_status: "rejected",
    rejection_reason: reason || "Steward rejected",
    processed_at: new Date().toISOString(),
  });
  return { status: "rejected", permalink };
}

export async function promotePrecase(adapter, permalink, opts = {}) {
  if (!permalink) return { error: "permalink required", status: 400 };
  const rows = await adapter.listPrecaseFeed(100);
  const row = rows.find((p) => p.permalink === permalink);
  if (!row) return { error: "Signal not found", status: 404 };
  if (row.case_id) {
    return { status: "exists", caseId: row.case_id, permalink };
  }

  const guess = classifyProblem(`${row.title || ""} ${row.subreddit || ""}`);
  const desk = canonicalDomain(opts.domain) || guess.domain || "civic";
  const source = row.subreddit ? "reddit" : "hackernews";
  const created = await adapter.createCase({
    topic: String(row.title || "Untitled signal").slice(0, 200),
    summary: String(row.title || "").slice(0, 500),
    pain_count: 1,
    solve_count: 0,
    status: "pending",
    source,
    domain: desk,
    discipline: opts.discipline || guess.discipline || null,
    permalinks: row.permalink ? [row.permalink] : [],
    subreddits: row.subreddit ? [row.subreddit] : [],
    confirmation_count: 0,
    lifecycle_state: "grey",
    mode: "community",
    category: desk,
    raw_input: row.title,
    actor_id: opts.actorId || null,
  });
  const caseId = created?.id;
  await adapter.updatePrecase(permalink, {
    ai_status: "promoted",
    case_id: caseId,
    processed_at: new Date().toISOString(),
  });
  return { status: "promoted", caseId, permalink, domain: desk };
}
