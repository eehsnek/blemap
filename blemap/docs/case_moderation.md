# Case moderation lifecycle

## States
| State | Meaning to users | Meaning to admins |
|---|---|---|
| visible | they can see the case, no filter | the case is visible to the public |
| under_review | the case is still visible but it has a tag/disclaimer | admins can file it under their hands |
| removed | users can't see the case | admins tagged it to remove it but they can still see it in their audit log |

## Visibility rules
- User-facing endpoints return **404** for a removed Case.
  (404, not 403 — a 403 confirms the Case exists and was removed.)
- Owner sees their own removed Case: **no** — owner gets 404 too.
  (Symmetry. An owner-facing exception is a new code path on every read
  and doesn't survive well into the admin-actions work.)
- Similarity matching includes hidden Cases: **partially** —
  `under_review` is included (it's user-visible, so matching it is
  consistent), `removed` is excluded (a new submission must never
  auto-attach to a removed Case).

## User-facing response for a Case under review
- Detail and list endpoints include an `under_review` flag
  (or the status string), so the frontend can render the disclaimer.

## Legal transitions
| From | Action | To | Allowed | Reason required |
|---|---|---|---|---|
| visible | flag_for_review | under_review | yes | yes |
| under_review | restore | visible | yes | no |
| under_review | remove | removed | yes | yes |
| visible | remove | removed | yes | yes |
| removed | restore | visible | yes | no |
| removed | flag_for_review | under_review | no | — |
| visible | restore | visible | no (reject, 409) | — |
| under_review | flag_for_review | under_review | no (reject, 409) | — |

<!-- after the three confirmations -->
## Filter enforcement
- Where the rule lives: **RLS on `cases`**, plus one explicit filter on the
  submission-confirm similarity query.
- Reason: user-facing reads use the session-aware anon client, so RLS
  enforces `<> 'removed'` for them automatically. Admin and the
  submission-confirm path use the service-role client, which bypasses RLS
  — that's intended for admin, but it means the confirm path must filter
  explicitly or it will match removed Cases.
- Policy: `USING (moderation_status <> 'removed')` — `under_review` is
  visible to users, so the filter is `<> 'removed'`, not `= 'visible'`.
- Admin paths: service-role client, unfiltered by design.
- Confirm-path similarity query: explicit `<> 'removed'` filter in the
  repository/SQL. Do not rely on RLS here.

## Enforcement status (Task 5 complete)

- **User-facing reads in `caseRepository.js`:** explicit `.neq("moderation_status", "removed")`
  on `getAllCases`, `getCaseById`, `getCasesClaimedByUser`, `getAllCaseTopics`.
- **Similarity search (`match_cases` RPC):** filters `moderation_status <> 'removed'`
  in SQL. This is the enforcement for the submission-confirm path, which uses
  the service client and therefore bypasses RLS.
- **Guard test:** `test/caseModerationFilter.test.js` asserts the four repository
  filters exist. Run with `node --test test/`.
- **RLS policy:** `users see non-removed cases` — DEPLOYED BUT INERT for
  `caseRepository.js`, because every read there uses `supabaseAdmin`
  (service role bypasses RLS). Policy becomes active only after the
  follow-up task below.

## Follow-up task (deferred from 1.4)

**Migrate user-facing reads in `caseRepository.js` to `createUserClient`.**
- Functions to migrate: `getAllCases`, `getCaseById`, `getCasesClaimedByUser`,
  `getAllCaseTopics`.
- Requires threading the user's session token from route → service → repository.
- Once done, the RLS policy becomes the enforcement mechanism for those reads;
  the explicit `.neq` filters can stay as defense-in-depth or be removed.
- **Not blocked on anything except time.** Do it before the codebase grows
  further, or the migration cost grows with it.

## Bugs

Bug found in Task 6: GET /cases without ?user_id= returns 500 (invalid input syntax for type uuid: "undefined"). getCases(undefined) passes undefined through to .eq("user_id", undefined). Fix: 400 if user_id is missing, or branch to getAllCases() when absent. Not part of 1.4.

A/C migration follow-up (already in the doc from Task 5): migrate getAllCases, getCaseById, getCasesClaimedByUser, getAllCaseTopics to createUserClient; the RLS policy then becomes active instead of inert.