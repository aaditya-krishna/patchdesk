# Seeded bug verification

- Date: 2026-10-14T09:21:45.193Z
- Target commit: `5707685b39f8ab806b08ac05d71e167345b85a97`
- Baseline full suite on target main: **passed** (22 tests passed)
- Result: **all seeded bugs reproduce and their reference fixes pass**

| Bug | Title | Regression before fix | After fix | Full suite after fix | Typecheck | As expected |
|---|---|---|---|---|---|---|
| B1 | Position-based actions in a filtered or sorted board view act on the wrong task | failed | passed | passed | passed | yes |
| B2 | Due dates display one day early in negative-offset timezones | failed | passed | passed | passed | yes |
| B3 | The last page of paginated results is missing its final item | failed | passed | passed | passed | yes |
| B4 | Label filters are case-sensitive | failed | passed | passed | passed | yes |
| B5 | Monthly recurrence from the 29th-31st overflows into the following month | failed | passed | passed | passed | yes |
| B6 | CSV export does not quote fields containing commas, quotes, or line breaks | failed | passed | passed | passed | yes |

Expected: before `failed`, after `passed`, full suite `passed`, typecheck `passed`. Outcomes come from `run-check.ts` parsing Vitest JSON reports.
