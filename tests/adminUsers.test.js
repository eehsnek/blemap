import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalWorkspaceRole,
  workspaceRoleLabel,
  manageableRoles,
} from "../backend/lib/adminUsers.js";

test("civic leftover roles collapse to Member", () => {
  assert.equal(canonicalWorkspaceRole("prospector"), "user");
  assert.equal(canonicalWorkspaceRole("poster"), "user");
  assert.equal(canonicalWorkspaceRole("guest"), "user");
  assert.equal(canonicalWorkspaceRole("user"), "user");
  assert.equal(canonicalWorkspaceRole("admin"), "admin");
  assert.equal(workspaceRoleLabel("prospector"), "Member");
  assert.equal(workspaceRoleLabel("admin"), "Archive Steward");
});

test("stewards can only assign Member or Archive Steward", () => {
  const ids = manageableRoles().map((r) => r.id);
  assert.deepEqual(ids, ["user", "admin"]);
  assert.equal(
    manageableRoles().find((r) => r.id === "admin")?.label,
    "Archive Steward"
  );
});
