from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from patchdesk_worker import pipeline
from patchdesk_worker.checkout import Checkout
from patchdesk_worker.config import WorkerConfig
from patchdesk_worker.github import DraftRequest, PublishError, PullRequest
from patchdesk_worker.process import ProcessResult
from patchdesk_worker.runner import RunnerResult

from .conftest import RUN_ID, TEST_FILE, MockClient, check_output, make_result
from .test_handoff_and_runner import handoff

Change = Callable[[Path], None]


def write_fix(repo: Path) -> None:
    (repo / "src" / "app.ts").write_text("export const value = 'fixed';\n", newline="\n")


def write_test(repo: Path) -> None:
    (repo / "tests").mkdir(exist_ok=True)
    (repo / TEST_FILE).write_text("test\n", newline="\n")


class MockRunner:
    """MOCK runner: applies the given changes and writes the given handoff."""

    name = "mock-runner"
    failure: tuple[str, str] | None = None
    reviewer_verdict: str | None = None

    def __init__(self, *changes: Change, handoff_body: dict[str, Any] | None = None) -> None:
        self.changes = changes
        self.handoff_body = handoff() if handoff_body is None else handoff_body

    def run(self, checkout: Checkout, context: dict[str, Any]) -> RunnerResult:
        for change in self.changes:
            change(checkout.path)
        if self.handoff_body:
            path = checkout.path / ".patchdesk" / "handoff.json"
            path.write_text(json.dumps(self.handoff_body))
        review = self.handoff_body.get("review") or {}
        return RunnerResult(
            model_ids=["mock-model"],
            input_tokens=5,
            output_tokens=7,
            reviewer_verdict=self.reviewer_verdict or review.get("verdict"),
            failure=self.failure,
            artifacts=[("transcript", "mock.jsonl", "mock transcript", "text/plain")],
        )


class MockSandbox:
    """MOCK sandbox: the test passes only if the fix is really present in the given clone."""

    def __init__(self, **overrides: ProcessResult) -> None:
        self.overrides = overrides
        self.seen: list[str] = []

    def install(self, repo: Path) -> ProcessResult:
        return self.overrides.get("install", make_result())

    def run_check(
        self, repo: Path, out_dir: Path, name: str, test_file: str | None, expect_test: str | None
    ) -> ProcessResult:
        self.seen.append(name)
        assert (repo / TEST_FILE).exists()
        assert out_dir.is_dir() and not any(out_dir.iterdir())
        fixed = "fixed" in (repo / "src" / "app.ts").read_text()
        real = check_output("passed" if fixed else "failed")
        return self.overrides.get(name.replace("-", "_"), real)

    def typecheck(self, repo: Path) -> ProcessResult:
        return self.overrides.get("typecheck", make_result())


def outcomes(client: MockClient) -> dict[str, str]:
    return {k: v["outcome"] for k, v in client.steps.items() if k.startswith("verify:")}


def test_verified_fix_is_offered_for_review(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    runner = MockRunner(write_fix, write_test)
    state = pipeline.process_run(claim, client, config, runner, MockSandbox())
    assert state == "review_required"
    assert outcomes(client) == {
        "verify:regression-before": "failed",
        "verify:regression-after": "passed",
        "verify:full-suite": "passed",
        "verify:typecheck": "passed",
    }
    [completion] = client.completions
    assert completion["runner"] == "mock-runner"
    assert completion["inputTokens"] == 5 and "costUsd" not in completion
    assert "+export const value = 'fixed';" in client.artifacts["diff/change.patch"]
    assert "handoff/handoff.json" in client.artifacts
    assert not (config.runs_dir / RUN_ID).exists()


@pytest.mark.parametrize("check", ["regression_after", "full_suite", "typecheck"])
@pytest.mark.parametrize("bad", ["failed", "not_run"])
def test_any_failed_or_not_run_check_blocks_success(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig, check: str, bad: str
) -> None:
    if bad == "not_run":
        result = make_result(137)
    elif check == "typecheck":
        result = make_result(2, "error TS1: x")
    else:
        result = check_output("failed")
    runner = MockRunner(write_fix, write_test)
    sandbox = MockSandbox(**{check: result})
    assert pipeline.process_run(claim, client, config, runner, sandbox) == "failed"
    assert outcomes(client)[f"verify:{check.replace('_', '-')}"] == bad
    assert client.completions[0]["errors"][0]["code"] == "checks_failed"


def test_test_that_passes_without_the_patch_is_not_a_reproduction(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    sandbox = MockSandbox(regression_before=check_output("passed"))
    runner = MockRunner(write_fix, write_test)
    assert pipeline.process_run(claim, client, config, runner, sandbox) == "failed"
    assert client.completions[0]["errors"][0]["code"] == "not_reproduced"
    assert sandbox.seen == ["regression-before"]
    assert outcomes(client)["verify:full-suite"] == "not_run"


@pytest.mark.parametrize(
    ("changes", "body", "code"),
    [
        ((write_test,), None, "no_fix"),
        ((write_fix,), None, "regression_test_missing"),
        ((write_fix, write_test), {}, "invalid_handoff"),
        (
            (write_fix, write_test, lambda repo: (repo / "package.json").unlink()),
            None,
            "path_policy",
        ),
    ],
    ids=["test-only", "no-test", "no-handoff", "forbidden-path"],
)
def test_unacceptable_changes_fail_before_any_code_runs(
    claim: dict[str, Any],
    client: MockClient,
    config: WorkerConfig,
    changes: tuple[Change, ...],
    body: dict[str, Any] | None,
    code: str,
) -> None:
    sandbox = MockSandbox()
    runner = MockRunner(*changes, handoff_body=body)
    assert pipeline.process_run(claim, client, config, runner, sandbox) == "failed"
    assert client.completions[0]["errors"][0]["code"] == code
    assert sandbox.seen == []
    assert set(outcomes(client).values()) == {"not_run"}


def test_unreproducible_ticket_needs_information(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    body = handoff(outcome="needs_information", missingInformation=["Which browser?"])
    state = pipeline.process_run(
        claim, client, config, MockRunner(handoff_body=body), MockSandbox()
    )
    assert state == "needs_information"
    assert "Which browser?" in client.completions[0]["summary"]


def test_failed_install_leaves_checks_not_run(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    sandbox = MockSandbox(install=make_result(1))
    runner = MockRunner(write_fix, write_test)
    assert pipeline.process_run(claim, client, config, runner, sandbox) == "failed"
    assert client.completions[0]["errors"][0]["code"] == "install_failed"
    assert set(outcomes(client).values()) == {"not_run"}


def test_lost_lease_stops_the_run_without_completing_it(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    client.lose_lease_at = "verify:full-suite"
    client.steps = {}

    # The initial not_run pre-report uses the same key, so only fail once checks have begun.
    original = client.put_step

    def put_step(run_id: str, step: dict[str, Any]) -> None:
        client.lose_lease_at = "verify:full-suite" if step["status"] == "running" else None
        original(run_id, step)

    client.put_step = put_step  # type: ignore[method-assign]
    runner = MockRunner(write_fix, write_test)
    assert pipeline.process_run(claim, client, config, runner, MockSandbox()) is None
    assert client.completions == []


def test_success_refused_by_the_server_becomes_a_recorded_failure(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    client.refuse_success = True
    runner = MockRunner(write_fix, write_test)
    assert pipeline.process_run(claim, client, config, runner, MockSandbox()) == "failed"
    assert [item["state"] for item in client.completions] == ["review_required", "failed"]


def test_large_artifacts_are_split_not_truncated(
    claim: dict[str, Any],
    client: MockClient,
    config: WorkerConfig,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(pipeline, "ARTIFACT_CHUNK", 10)
    run = pipeline._Run(claim, client, config, MockRunner(), MockSandbox(), lambda: None)
    run.upload("log", "big.log", "a" * 10 + "b" * 5)
    assert client.artifacts == {
        "log/big.log.part1of2": "a" * 10,
        "log/big.log.part2of2": "b" * 5,
    }


APPROVED = handoff(review={"verdict": "approve", "concerns": []})


class MockPublisher:
    """MOCK publisher: records requests and never contacts GitHub."""

    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.requests: list[DraftRequest] = []

    def publish(
        self, request: DraftRequest, target: Path, run_dir: Path, patch: Path
    ) -> PullRequest:
        self.requests.append(request)
        if self.error:
            raise self.error
        return PullRequest("https://github.com/owner/demo/pull/7", 7)


def test_verified_and_reviewed_fix_opens_a_draft_pr(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    publisher = MockPublisher()
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    state = pipeline.process_run(claim, client, config, runner, MockSandbox(), publisher)
    assert state == "draft_pr_created"
    assert client.completions[0]["prUrl"] == "https://github.com/owner/demo/pull/7"
    assert client.completions[0]["prNumber"] == 7
    [request] = publisher.requests
    assert [(name, outcome) for name, outcome, _ in request.checks] == [
        ("regression-before", "failed"),
        ("regression-after", "passed"),
        ("full-suite", "passed"),
        ("typecheck", "passed"),
    ]


def test_failed_checks_never_reach_the_publisher(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    publisher = MockPublisher()
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    sandbox = MockSandbox(full_suite=make_result(137))
    assert pipeline.process_run(claim, client, config, runner, sandbox, publisher) == "failed"
    assert publisher.requests == []


@pytest.mark.parametrize("review", [None, {"verdict": "changes_requested", "concerns": []}])
def test_no_pr_without_an_approving_reviewer(
    claim: dict[str, Any],
    client: MockClient,
    config: WorkerConfig,
    review: dict[str, Any] | None,
) -> None:
    publisher = MockPublisher()
    runner = MockRunner(write_fix, write_test, handoff_body=handoff(review=review))
    state = pipeline.process_run(claim, client, config, runner, MockSandbox(), publisher)
    assert state == "review_required"
    assert publisher.requests == []


def test_agent_cannot_misreport_the_reviewer(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    publisher = MockPublisher()
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    runner.reviewer_verdict = "changes_requested"
    state = pipeline.process_run(claim, client, config, runner, MockSandbox(), publisher)
    assert state == "review_required"
    assert publisher.requests == []


def test_run_that_hit_a_limit_fails_whatever_its_handoff_says(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    sandbox = MockSandbox()
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    runner.failure = ("token_budget", "the run used up its token budget")
    assert pipeline.process_run(claim, client, config, runner, sandbox) == "failed"
    [completion] = client.completions
    assert completion["errors"][0]["code"] == "token_budget"
    assert completion["inputTokens"] == 5
    assert "transcript/mock.jsonl" in client.artifacts
    assert sandbox.seen == []


def test_fixture_runs_never_open_a_pr(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    publisher = MockPublisher()
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    runner.name = "fixture-answer-key"
    state = pipeline.process_run(claim, client, config, runner, MockSandbox(), publisher)
    assert state == "review_required"
    assert publisher.requests == []
    assert "fixture runs never open one" in client.completions[0]["summary"]


def test_eval_variants_never_open_a_pr(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    publisher = MockPublisher()
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    runner.name = "claude-code-docker:no-skill"
    state = pipeline.process_run(claim, client, config, runner, MockSandbox(), publisher)
    assert state == "review_required"
    assert publisher.requests == []


def test_publish_failure_keeps_the_verified_change_for_review(
    claim: dict[str, Any], client: MockClient, config: WorkerConfig
) -> None:
    publisher = MockPublisher(PublishError("HTTP 403"))
    runner = MockRunner(write_fix, write_test, handoff_body=APPROVED)
    state = pipeline.process_run(claim, client, config, runner, MockSandbox(), publisher)
    assert state == "review_required"
    assert client.completions[0]["errors"] == [{"code": "publish_failed", "message": "HTTP 403"}]
    assert client.steps["publish"]["status"] == "failed"
    assert "prUrl" not in client.completions[0]
