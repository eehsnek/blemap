import { test } from "node:test";
import assert from "node:assert/strict";
import {
  persistSubmitDraft,
  loadSubmitDraft,
  dropSubmitDraft,
} from "../backend/lib/submitDrafts.js";

function brokenClient() {
  return {
    from() {
      return {
        upsert() {
          return { error: { message: "Could not find the table 'public.submit_drafts'" } };
        },
        select() {
          return this;
        },
        delete() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle() {
          return { data: null, error: { message: "Could not find the table 'public.submit_drafts'" } };
        },
      };
    },
  };
}

test("dropSubmitDraft does not throw when the query builder has no catch", async () => {
  const drafts = new Map([["d1", { id: "d1" }]]);
  await dropSubmitDraft(brokenClient(), drafts, "d1");
  assert.equal(drafts.has("d1"), false);
});

test("persistSubmitDraft keeps going when the drafts table is missing", async () => {
  await persistSubmitDraft(brokenClient(), {
    id: "d1",
    user_id: "u1",
    raw_input: "text",
    analysis: {},
    expiresAt: Date.now() + 1000,
  });
});

test("loadSubmitDraft returns the in-memory draft even if supabase is down", async () => {
  const live = {
    id: "d1",
    user_id: "u1",
    analysis: { isValid: true },
    expiresAt: Date.now() + 60_000,
  };
  const drafts = new Map([["d1", live]]);
  const loaded = await loadSubmitDraft(brokenClient(), drafts, "d1");
  assert.equal(loaded, live);
});
