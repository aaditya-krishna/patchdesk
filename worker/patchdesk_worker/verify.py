"""Turns raw command results into test outcomes. Results are parsed, never inferred.

A check is `passed` or `failed` only when run-check.ts reported it, the
container exit code agrees, and the test counts support it. Everything else
(crash, timeout, missing or inconsistent output) is `not_run`.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Literal

from .process import ProcessResult

Outcome = Literal["passed", "failed", "not_run"]

#: Exit codes run-check.ts uses for each outcome.
_EXIT_CODES: dict[str, int] = {"passed": 0, "failed": 1, "not_run": 2}
#: Exit codes tsc uses to report type errors. Anything else is a crash or a container failure.
_TSC_ERROR_CODES = (1, 2)


@dataclass(frozen=True)
class Check:
    outcome: Outcome
    reason: str
    #: Status of the named test in the report; None when no test was named or it was not found.
    expected_test_status: str | None = None


def _not_run(reason: str) -> Check:
    return Check("not_run", reason)


def _process_problem(result: ProcessResult) -> str | None:
    if result.start_error is not None:
        return f"command could not start: {result.start_error}"
    if result.timed_out:
        return "command timed out"
    if result.exit_code is None:
        return "command was killed before exiting"
    return None


def _count(report: dict[str, Any], key: str) -> int:
    value = report.get(key)
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def _expected_status(report: dict[str, Any], expect_test: str) -> str | None:
    tests = report.get("tests")
    for test in tests if isinstance(tests, list) else []:
        if isinstance(test, dict) and expect_test in str(test.get("name", "")):
            return str(test.get("status"))
    return None


def parse_check(result: ProcessResult, expect_test: str | None = None) -> Check:
    """Classifies one run-check.ts invocation from the JSON it printed."""
    problem = _process_problem(result)
    if problem:
        return _not_run(problem)
    try:
        data = json.loads(result.stdout)
    except ValueError:
        return _not_run(f"no parseable check result (exit code {result.exit_code})")
    if not isinstance(data, dict) or data.get("outcome") not in _EXIT_CODES:
        return _not_run("check result has no valid outcome")
    outcome: Outcome = data["outcome"]
    reason = str(data.get("reason", ""))
    if result.exit_code != _EXIT_CODES[outcome]:
        return _not_run(f"check reported {outcome} but exited {result.exit_code}")
    if outcome == "not_run":
        return _not_run(reason or "check did not run")

    report = data.get("report")
    if not isinstance(report, dict):
        return _not_run(f"check reported {outcome} without a test report")
    passed, failed = _count(report, "passed"), _count(report, "failed")
    if passed + failed == 0:
        return _not_run("no tests were executed")
    if outcome == "passed" and failed > 0:
        return _not_run(f"check reported passed with {failed} failed tests")
    if expect_test is None:
        return Check(outcome, reason)
    status = _expected_status(report, expect_test)
    if status not in ("passed", "failed"):
        return _not_run(f"expected test did not run: {expect_test}")
    return Check(outcome, reason, status)


def parse_typecheck(result: ProcessResult) -> Check:
    problem = _process_problem(result)
    if problem:
        return _not_run(problem)
    if result.exit_code == 0:
        return Check("passed", "tsc exited 0")
    if result.exit_code in _TSC_ERROR_CODES and "error TS" in result.stdout:
        return Check("failed", f"tsc reported {result.stdout.count('error TS')} errors")
    return _not_run(f"tsc did not complete (exit code {result.exit_code})")


def reproduced(check: Check) -> bool:
    """True only when the named regression test itself failed, not some other test in the file."""
    return check.outcome == "failed" and check.expected_test_status == "failed"
