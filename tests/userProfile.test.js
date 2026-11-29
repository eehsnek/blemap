import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUserProfile, roleLabel } from "../backend/lib/userProfile.js";
import { createMemoryStore } from "../backend/store/memoryStore.js";

test("roleLabel maps admin to Archive Steward", () => {
  assert.equal(roleLabel("admin", true), "Archive Steward");
  assert.equal(roleLabel("user", false), "Member");
  assert.equal(roleLabel("prospector", false), "Member");
});

test("buildUserProfile counts submissions validations and solves", () => {
  const profile = buildUserProfile({
    account: {
      id: "u1",
      email: "ada@blemap.dev",
      username: "ada",
      role: "user",
    },
    cases: [
      { id: "c1", topic: "A", submitted_by: "u1", status: "pending", domain: "tech" },
      { id: "c2", topic: "B", claimed_by: "u1", lifecycle_state: "green", status: "published", domain: "law" },
      { id: "c3", topic: "C", status: "published", domain: "tech", user_confirmed: true },
    ],
    confirmationIds: ["c3"],
    solves: [{ case_id: "c2", user_id: "u1", accepted: true }],
  });
  assert.equal(profile.stats.submitted, 1);
  assert.equal(profile.stats.validations, 1);
  assert.equal(profile.stats.solved, 1);
  assert.equal(profile.stats.consensusRate, 100);
  assert.equal(profile.roleLabel, "Member");
});

test("memory store getUserProfile returns ledger arrays", async () => {
  const store = createMemoryStore();
  const profile = await store.getUserProfile("profile-user", {
    email: "profile-user@example.com",
    role: "user",
  });
  assert.equal(Array.isArray(profile.submitted), true);
  assert.equal(Array.isArray(profile.validated), true);
  assert.equal(profile.email, "profile-user@example.com");
});
