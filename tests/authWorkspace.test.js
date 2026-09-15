import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchLoginWorkspace,
  AUTH_HINTS,
  AUTH_MESSAGES,
} from "../frontend/lib/authWorkspace.js";

test("community login with a community account opens the community workspace", () => {
  const result = matchLoginWorkspace({ intended: "community", isAdmin: false });
  assert.deepEqual(result, { ok: true, workspace: "community" });
});

test("community login with a steward account is rejected with advice", () => {
  const result = matchLoginWorkspace({ intended: "community", isAdmin: true });
  assert.equal(result.ok, false);
  assert.equal(result.hint, AUTH_HINTS.stewardOnCommunity);
  assert.equal(result.redirect, "steward");
  assert.equal(result.message, AUTH_MESSAGES.stewardOnCommunity);
});

test("steward login with a steward account opens the desk", () => {
  const result = matchLoginWorkspace({ intended: "steward", isAdmin: true });
  assert.deepEqual(result, { ok: true, workspace: "steward" });
});

test("steward login with a community account is rejected with advice", () => {
  const result = matchLoginWorkspace({ intended: "steward", isAdmin: false });
  assert.equal(result.ok, false);
  assert.equal(result.hint, AUTH_HINTS.communityOnSteward);
  assert.equal(result.redirect, "community");
  assert.equal(result.message, AUTH_MESSAGES.communityOnSteward);
});
