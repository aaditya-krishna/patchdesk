from __future__ import annotations

import json

import pytest

from patchdesk_worker.process import ProcessResult
from patchdesk_worker.verify import parse_check, parse_typecheck, reproduced

from .conftest import TEST_NAME, check_output, make_result


def test_reports_pass_and_fail() -> None:
    assert parse_check(check_output("passed")).outcome == "passed"
    failed = parse_check(check_output("failed"), TEST_NAME)
    assert failed.outcome == "failed"
    assert reproduced(failed)


@pytest.mark.parametrize(
    "result",
    [
        make_result(0, ""),
        make_result(0, "all good, trust me"),
        make_result(0, "[]"),
        make_result(0, '{"outcome": "success"}'),
        make_result(137, ""),
        make_result(None, "", timed_out=True),
        make_result(None, check_output("passed").stdout),
        ProcessResult(["docker"], None, "", "", False, start_error="docker not found"),
    ],
    ids=["empty", "text", "not-object", "bad-outcome", "killed", "timeout", "no-exit", "no-start"],
)
def test_missing_or_broken_output_is_not_run(result: ProcessResult) -> None:
    assert parse_check(result).outcome == "not_run"


def test_outcome_that_contradicts_its_evidence_is_not_run() -> None:
    passed = check_output("passed")
    assert parse_check(make_result(1, passed.stdout)).outcome == "not_run"
    assert parse_check(check_output("passed", failed=1)).outcome == "not_run"
    assert parse_check(check_output("passed", passed=0)).outcome == "not_run"
    no_report = json.dumps({"outcome": "passed", "reason": "", "report": None})
    assert parse_check(make_result(0, no_report)).outcome == "not_run"


def test_named_test_must_have_run() -> None:
    assert parse_check(check_output("passed"), "another test").outcome == "not_run"
    skipped = check_output("passed", test_status="skipped", passed=3)
    assert parse_check(skipped, TEST_NAME).outcome == "not_run"


def test_another_test_failing_is_not_a_reproduction() -> None:
    result = check_output("failed", test_status="passed", failed=1)
    assert not reproduced(parse_check(result, TEST_NAME))


def test_typecheck_distinguishes_type_errors_from_crashes() -> None:
    assert parse_typecheck(make_result(0)).outcome == "passed"
    assert parse_typecheck(make_result(2, "a.ts(1,1): error TS2322: no")).outcome == "failed"
    assert parse_typecheck(make_result(1, "Cannot find module")).outcome == "not_run"
    assert parse_typecheck(make_result(137)).outcome == "not_run"
    assert parse_typecheck(make_result(None, timed_out=True)).outcome == "not_run"
