import { searchReddit } from "../scraper/reddit.js";

const HN_SEARCH = "https://hn.algolia.com/api/v1/search";
const hitsByUser = new Map();

export function normalizeResearchQuery(raw) {
  return String(raw || "").trim().replace(/\s+/g, " ").slice(0, 200);
}

export function checkResearchRate(userId, now = Date.now()) {
  const limit = 12;
  const windowMs = 15 * 60 * 1000;
  const key = String(userId || "anon");
  const hits = (hitsByUser.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    return { ok: false, retryAfterMs: windowMs - (now - hits[0]) };
  }
  hits.push(now);
  hitsByUser.set(key, hits);
  return { ok: true, remaining: limit - hits.length };
}

export function resetResearchRate() {
  hitsByUser.clear();
}

export function permalinkFromHnId(id) {
  return `https://news.ycombinator.com/item?id=${id}`;
}

export function normalizeHnHit(hit) {
  const id = hit?.objectID || hit?.story_id;
  const title = String(hit?.title || "").trim();
  if (!id || !title) return null;
  const body = String(hit?.story_text || hit?.url || "").trim().slice(0, 800);
  return {
    id: `hn:${id}`,
    source: "hackernews",
    title,
    body,
    permalink: permalinkFromHnId(id),
    subreddit: "HN",
    score: Number(hit?.points || 0),
  };
}

export function normalizeRedditPost(post) {
  const title = String(post?.title || "").trim();
  const permalink = post?.permalink;
  if (!title || !permalink) return null;
  const href = permalink.startsWith("http")
    ? permalink
    : `https://www.reddit.com${permalink}`;
  return {
    id: `reddit:${href}`,
    source: "reddit",
    title,
    body: String(post.selftext || "").slice(0, 800),
    permalink: href,
    subreddit: post.subreddit || null,
    score: 0,
  };
}

export function mergeResearchHits(batches, { limit = 10 } = {}) {
  const seen = new Set();
  const out = [];
  const queues = batches.map((batch) => [...(batch || [])]);
  let progressed = true;
  while (out.length < limit && progressed) {
    progressed = false;
    for (const queue of queues) {
      while (queue.length) {
        const row = queue.shift();
        if (!row?.permalink || seen.has(row.permalink)) continue;
        seen.add(row.permalink);
        out.push(row);
        progressed = true;
        break;
      }
      if (out.length >= limit) break;
    }
  }
  return out;
}

async function searchHackerNews(query, { fetchImpl = fetch, limit = 8 } = {}) {
  const url = `${HN_SEARCH}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${limit}`;
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Hacker News search failed: ${res.status}`);
  const json = await res.json();
  return (json.hits || []).map(normalizeHnHit).filter(Boolean);
}

/**
 * Query-directed search (not firehose ingest).
 */
export async function searchWebProblems(query, opts = {}) {
  const q = normalizeResearchQuery(query);
  if (q.length < 3) {
    return { error: "Enter at least 3 characters to search.", status: 400 };
  }

  const errors = [];
  const batches = [];

  try {
    batches.push(await searchHackerNews(q, opts));
  } catch (err) {
    errors.push({ source: "hackernews", message: err.message });
  }

  try {
    const reddit = await searchReddit(q, 8);
    batches.push(reddit.map(normalizeRedditPost).filter(Boolean));
  } catch (err) {
    errors.push({ source: "reddit", message: err.message });
  }

  const results = mergeResearchHits(batches, { limit: opts.limit ?? 10 });
  return {
    query: q,
    results,
    sources: {
      hackernews: !errors.some((e) => e.source === "hackernews"),
      reddit: !errors.some((e) => e.source === "reddit"),
    },
    errors,
  };
}
