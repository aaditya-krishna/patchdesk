# Recorded subagent runs

Real Claude Code sessions on 2026-12-31 (Claude Code 2.1.348, `claude-opus-5-5`), run by hand in a scratch clone of `patchdesk-demo-target`. They show that each subagent works as configured. They are **not** worker runs: there was no container or gateway, and the main session was told which subagent to call.

The ticket was the text of eval case EV-003 (seeded bug B3: the last item is missing from the last page). Neither subagent was told the cause. Both used only read-only tools, and nothing was denied.

|                                         | `bug-investigator`                                                  | `patch-reviewer`                            |
| --------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------- |
| Tools called                            | `get_ticket`, `search_resolved_tickets`, Read, Grep, Glob (8 calls) | `get_ticket`, Read, Grep, Glob (10 calls)   |
| Subagent time                           | 21.9 s                                                              | 30.6 s                                      |
| Subagent tokens                         | 17,409                                                              | 13,838                                      |
| Whole session, including the main agent | 33.6 s, $0.27                                                       | 45.0 s, $0.22                               |
| Result                                  | Correct cause, with high confidence                                 | `changes_requested`, with one major finding |

## bug-investigator

It named `src/pagination.ts:19`, where the end index is capped at `items.length - 1`, and showed that this gives exactly the 50, 50, and 19 items in the report. It rejected unstable ordering (`resolved/RT-106`) because `sortTasks` already breaks ties by ID. It also noticed that the reporter's URL, `/api/projects/7/tasks`, does not exist in this repository.

## patch-reviewer

The patch was the reference fix for B3 with its reproduction test, and all three checks came from `run-check.ts` (`failed`, `passed`, `passed`).

The reviewer confirmed the fix and the check results, then requested changes. The test file still began with the comment "ANSWER KEY (PatchDesk evals). Never copy into the target repository", which was left in by mistake when the patch was prepared. It treated the comment as data and asked where the test came from. It also listed untested cases: totals that divide evenly into pages, a single page, and the HTTP endpoint.
