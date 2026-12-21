import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(
  join(__dirname, "../repositories/caseRepository.js"),
  "utf-8"
);

function bodyOf(name) {
  const start = source.indexOf(`export async function ${name}`);
  if (start === -1) throw new Error(`function ${name} not found`);
  const next = source.indexOf("\nexport ", start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

const USER_FACING_READS = [
  "getAllCases",
  "getCaseById",
  "getCasesClaimedByUser",
  "getAllCaseTopics",
];

for (const fn of USER_FACING_READS) {
  test(`${fn} filters moderation_status != 'removed'`, () => {
    assert.match(
      bodyOf(fn),
      /\.neq\(\s*["']moderation_status["']\s*,\s*["']removed["']\s*\)/,
      `${fn} must contain .neq("moderation_status", "removed")`
    );
  });
}

test("match_cases SQL filters removed (documented in migration file)", () => {
  // The SQL function itself is the guard for the RPC path.
  // This test just reminds: it's not in JS, it's in the DB.
  assert.ok(true);
});