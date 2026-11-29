import { test } from "node:test";
import assert from "node:assert/strict";
import { searchReddit } from "../backend/scraper/reddit.js";

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("searchReddit skips blocked Reddit JSON and uses the archive fallback", async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.includes("old.reddit.com")) return jsonResponse(404, { message: "Not Found" });
    if (url.includes("reddit.com")) return jsonResponse(403, { message: "blocked" });
    if (url.includes("pullpush.io")) {
      return jsonResponse(200, {
        data: [
          {
            title: "Landlord kept my deposit",
            permalink: "/r/legaladvice/comments/abc/deposit/",
            subreddit: "legaladvice",
            selftext: "Three months late.",
          },
        ],
      });
    }
    return jsonResponse(500, {});
  };

  const rows = await searchReddit("security deposit", 4, { fetchImpl });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, "reddit");
  assert.equal(rows[0].title, "Landlord kept my deposit");
  assert.equal(rows[0].permalink, "/r/legaladvice/comments/abc/deposit/");
  assert.match(rows[0].subreddit, /legaladvice/);
  assert.ok(seen.some((u) => u.includes("www.reddit.com")));
  assert.ok(seen.some((u) => u.includes("pullpush.io")));
});

test("searchReddit does not send a bearer token to public Reddit URLs", async () => {
  const headersByHost = [];
  const fetchImpl = async (url, init) => {
    headersByHost.push({ url, auth: init?.headers?.Authorization || null });
    if (url.includes("pullpush.io")) {
      return jsonResponse(200, { data: [] });
    }
    return jsonResponse(403, {});
  };

  await searchReddit("deposit", 2, { fetchImpl });
  const publicCalls = headersByHost.filter((h) => h.url.includes("www.reddit.com"));
  assert.ok(publicCalls.length);
  for (const call of publicCalls) {
    assert.equal(call.auth, null);
  }
});
