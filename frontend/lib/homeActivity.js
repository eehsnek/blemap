const YOU_PREFIX = {
  confirmed: "You validated",
  submitted: "You submitted",
  claimed: "You claimed",
  unclaimed: "You unclaimed",
  published: "You published",
  pain_added: "You marked pain on",
  marked_solved: "You marked solved",
  solve_accepted: "You accepted a solution for",
};

function ts(item) {
  return item?.created_at ? new Date(item.created_at).getTime() : 0;
}

function actorId(item) {
  return item?.actor_id || item?.submitted_by || item?.metadata?.actor_id || null;
}

function isMine(item, userId) {
  if (!userId) return false;
  const actor = actorId(item);
  return Boolean(actor && String(actor) === String(userId));
}

function kindOf(item) {
  if (item.type === "case") return "submitted";
  return item.event_type || "submitted";
}

function byTimeDesc(a, b) {
  return ts(b) - ts(a);
}

/**
 * Collapse Home activity: drop ingest, one row per case, personal actions first.
 */
export function digestHomeActivity(items = [], userId = null) {
  const groups = new Map();

  const take = (item, { seedOnly = false } = {}) => {
    const key = `case:${item.case_id || item.topic || "unknown"}`;
    const existing = groups.get(key);
    if (seedOnly && existing) return;
    const kind = kindOf(item);
    const mine = isMine(item, userId);
    const at = ts(item);
    if (!existing) {
      groups.set(key, {
        case_id: item.case_id || null,
        topic: item.topic ?? item.metadata?.topic ?? null,
        created_at: item.created_at,
        mine,
        latestKind: kind,
        latestMineKind: mine ? kind : null,
        mineCreatedAt: mine ? item.created_at : null,
        counts: { [kind]: 1 },
      });
      return;
    }
    existing.counts[kind] = (existing.counts[kind] || 0) + 1;
    if (item.topic) existing.topic = item.topic;
    if (item.case_id) existing.case_id = item.case_id;
    if (at >= ts(existing)) {
      existing.created_at = item.created_at;
      existing.latestKind = kind;
    }
    if (mine) {
      existing.mine = true;
      if (at >= ts({ created_at: existing.mineCreatedAt })) {
        existing.latestMineKind = kind;
        existing.mineCreatedAt = item.created_at;
        existing.created_at = item.created_at;
      }
    }
  };

  for (const item of items) {
    if (!item || item.type === "scrape") continue;
    if (item.type === "case") continue;
    take(item);
  }
  for (const item of items) {
    if (!item || item.type !== "case") continue;
    take(item, { seedOnly: true });
  }

  const rows = [...groups.values()];
  const personal = rows.filter((row) => row.mine).sort(byTimeDesc);
  const archive = rows.filter((row) => !row.mine).sort(byTimeDesc);
  return [...personal, ...archive];
}

export function homeActivityLabel(row) {
  const topic = row?.topic || "a case";
  if (row?.mine) {
    const kind = row.latestMineKind || row.latestKind;
    if (kind === "solve_added") {
      const n = row.counts?.solve_added || 1;
      return n > 1
        ? `You proposed ${n} solutions for ${topic}`
        : `You proposed a solution for ${topic}`;
    }
    const prefix = YOU_PREFIX[kind] || "You updated";
    return `${prefix} ${topic}`;
  }

  const kind = row?.latestKind;
  const n = Number(row?.counts?.[kind] || 1);
  if (kind === "solve_added") {
    return n > 1
      ? `${n} solutions proposed for ${topic}`
      : `Solution proposed: ${topic}`;
  }
  if (kind === "submitted") return `New case: ${topic}`;

  const labels = {
    confirmed: "Validated",
    published: "Published to matrix",
    pain_added: "Pain vote added",
    claimed: "Case claimed",
    solve_accepted: "Solution accepted",
    marked_solved: "Marked solved",
    merged_signal: "Signal merged",
  };
  const label = labels[kind] || kind || "Updated";
  if (n > 1) {
    const plurals = {
      "solution proposed": "solutions proposed",
      validated: "validations",
      "pain vote added": "pain votes added",
      "case claimed": "cases claimed",
      "solution accepted": "solutions accepted",
      "signal merged": "signals merged",
    };
    const counted = plurals[label.toLowerCase()] || `${label.toLowerCase()}s`;
    return `${n} ${counted} for ${topic}`;
  }
  return `${label}: ${topic}`;
}
