import { test } from "node:test";
import assert from "node:assert/strict";
import {
  digestHomeActivity,
  homeActivityLabel,
} from "../frontend/lib/homeActivity.js";

test("digestHomeActivity drops ingest and collapses one case to one row", () => {
  const rows = digestHomeActivity(
    [
      {
        type: "scrape",
        promoted: 6,
        scraped: 8,
        created_at: "2026-01-01T04:00:00Z",
      },
      {
        type: "event",
        event_type: "confirmed",
        case_id: "a",
        topic: "Xanor",
        actor_id: "me",
        created_at: "2026-01-01T03:00:00Z",
      },
      {
        type: "event",
        event_type: "submitted",
        case_id: "a",
        topic: "Xanor",
        actor_id: "other",
        created_at: "2026-01-01T01:00:00Z",
      },
      {
        type: "case",
        case_id: "a",
        topic: "Xanor",
        created_at: "2026-01-01T01:00:00Z",
      },
      {
        type: "event",
        event_type: "solve_added",
        case_id: "b",
        topic: "Deposit",
        created_at: "2026-01-01T02:00:00Z",
      },
      {
        type: "event",
        event_type: "solve_added",
        case_id: "b",
        topic: "Deposit",
        created_at: "2026-01-01T02:10:00Z",
      },
      {
        type: "event",
        event_type: "solve_added",
        case_id: "b",
        topic: "Deposit",
        created_at: "2026-01-01T02:20:00Z",
      },
      {
        type: "event",
        event_type: "solve_added",
        case_id: "b",
        topic: "Deposit",
        created_at: "2026-01-01T02:30:00Z",
      },
    ],
    "me"
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].mine, true);
  assert.equal(rows[0].case_id, "a");
  assert.equal(homeActivityLabel(rows[0]), "You validated Xanor");
  assert.equal(rows[1].mine, false);
  assert.equal(homeActivityLabel(rows[1]), "4 solutions proposed for Deposit");
});

test("digestHomeActivity pins personal actions above archive", () => {
  const rows = digestHomeActivity(
    [
      {
        type: "event",
        event_type: "submitted",
        case_id: "old",
        topic: "Old case",
        created_at: "2026-01-01T05:00:00Z",
      },
      {
        type: "event",
        event_type: "confirmed",
        case_id: "mine",
        topic: "Mine",
        actor_id: "me",
        created_at: "2026-01-01T01:00:00Z",
      },
    ],
    "me"
  );
  assert.equal(rows[0].topic, "Mine");
  assert.equal(rows[1].topic, "Old case");
});
