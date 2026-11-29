import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeHnHit,
  normalizeRedditPost,
  mergeResearchHits,
  normalizeResearchQuery,
  checkResearchRate,
  resetResearchRate,
} from "../backend/lib/researchSearch.js";

test("normalizeHnHit builds a permalink from Algolia objectID", () => {
  const row = normalizeHnHit({
    objectID: "123",
    title: "Ask HN: How do I get my deposit back?",
    story_text: "Landlord delayed three months.",
    points: 42,
  });
  assert.equal(row.source, "hackernews");
  assert.equal(row.permalink, "https://news.ycombinator.com/item?id=123");
  assert.match(row.title, /deposit/i);
});

test("normalizeRedditPost absolutizes permalinks", () => {
  const row = normalizeRedditPost({
    title: "Deposit withheld",
    permalink: "/r/legaladvice/comments/abc/deposit/",
    selftext: "Please help",
    subreddit: "r/legaladvice",
  });
  assert.equal(row.source, "reddit");
  assert.equal(
    row.permalink,
    "https://www.reddit.com/r/legaladvice/comments/abc/deposit/"
  );
});

test("mergeResearchHits drops duplicate permalinks and caps length", () => {
  const merged = mergeResearchHits(
    [
      [
        { permalink: "https://a", title: "A" },
        { permalink: "https://b", title: "B" },
      ],
      [{ permalink: "https://a", title: "A again" }],
    ],
    { limit: 1 }
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].permalink, "https://a");
});

test("mergeResearchHits interleaves sources instead of draining one first", () => {
  const merged = mergeResearchHits(
    [
      [
        { permalink: "https://hn-1", title: "HN 1" },
        { permalink: "https://hn-2", title: "HN 2" },
      ],
      [{ permalink: "https://reddit-1", title: "Reddit 1" }],
    ],
    { limit: 3 }
  );
  assert.deepEqual(
    merged.map((r) => r.permalink),
    ["https://hn-1", "https://reddit-1", "https://hn-2"]
  );
});

test("normalizeResearchQuery trims and caps length", () => {
  assert.equal(normalizeResearchQuery("  deposit   dispute  "), "deposit dispute");
  assert.equal(normalizeResearchQuery("x".repeat(250)).length, 200);
});

test("checkResearchRate blocks after the window fills", () => {
  resetResearchRate();
  let last = { ok: true };
  for (let i = 0; i < 13; i++) {
    last = checkResearchRate("u1", 1_000);
  }
  assert.equal(last.ok, false);
  assert.ok(last.retryAfterMs > 0);
  resetResearchRate();
});
