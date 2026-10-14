# Seeded bugs in `patchdesk-demo-target` (answer key)

**This directory is an answer key.** It lives in PatchDesk, never in the target repository, so an agent investigating the target cannot read it. Nothing here is ingested into the retrieval corpus.

The target is **Taskboard**, a small TypeScript task library with an HTTP API (`patchdesk-demo-target`, local path in `PATCHDESK_TARGET_REPO_PATH`). Its README's "Behavior" section is the specification. Each bug below violates one sentence of that specification. The target's own test suite passes on `main` and does not exercise any of these bugs.

Verify everything with:

```bash
pnpm seeded-bugs:verify
```

For each bug, in a fresh clone of the target, the verifier runs the reproduction test (it must fail), applies the reference fix (the test must then pass), and runs the full suite and typecheck (both must pass). Results go to `evals/reports/<date>-seeded-bugs.md`.

| Bug | Spec it violates                                                          | Eval tickets   | Reproduction                                                                  | Expected                           | Actual (on `main`)                                                             |
| --- | ------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------ |
| B1  | Position-based actions act on the task shown at that position in the view | EV-001, EV-031 | Labels: task 1 `ops`, tasks 2-3 `launch`. Filter by `launch`, `completeAt(1)` | Task 3 ("Draft press kit") done    | Task 2 done: the position is looked up in the unfiltered list                  |
| B2  | A due date shows the same calendar date in every timezone                 | EV-002, EV-032 | `formatDueDate("2026-03-10", "America/Chicago")`                              | `Mar 10`                           | `Mar 9`: the date is parsed as UTC midnight and shown in the viewer's timezone |
| B3  | Every item appears on exactly one page                                    | EV-003, EV-047 | 60 items, `pageSize` 25, pages 1-3                                            | 25, 25, 10 items                   | 25, 25, 9: the end index is capped at `length - 1`                             |
| B4  | Label filters are case-insensitive                                        | EV-004, EV-046 | Labels `urgent` and `Urgent`, filter `Urgent`                                 | Both tasks                         | Only `Urgent`: exact string match                                              |
| B5  | Monthly recurrence falls on the last day of a shorter month               | EV-005, EV-033 | `nextDueDate("2026-01-31", monthly)`                                          | `2026-02-28`                       | `2026-03-03`: `setUTCMonth` overflows                                          |
| B6  | CSV export quotes fields with commas, quotes, and line breaks             | EV-006, EV-034 | Title `Review budget, Q3`                                                     | `"Review budget, Q3"` in one field | Unquoted: the row gains a column                                               |

Files:

- `bugs.json`: machine-readable manifest (bug ID, file, linked eval cases, related corpus sources, regression test name).
- `repro/Bx.test.ts`: the reproduction test, copied into the target's `tests/` during verification.
- `fixes/Bx.patch`: a minimal reference fix (12-19 diff lines). It shows the bug is fixable in a small change. It is not the only correct fix, and the agent is not graded on matching it.

Known simplification: B5's reference fix clamps to the next month's last day but does not remember the original anchor day (Jan 31 → Feb 28 → Mar 28). The target README specifies only the clamping. The corpus doc `doc/recurring-tasks` describes anchor-preserving behavior (Mar 31), which goes beyond the target's spec.
