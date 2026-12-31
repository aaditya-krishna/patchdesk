from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from patchdesk_worker import checkout as co
from patchdesk_worker.__main__ import create_runner
from patchdesk_worker.claude_runner import ClaudeRunner
from patchdesk_worker.config import ConfigError, WorkerConfig
from patchdesk_worker.handoff import HandoffError, parse_handoff
from patchdesk_worker.runner import FixtureRunner
from patchdesk_worker.sandbox import DockerSandbox

from .conftest import RUN_ID, TEST_FILE, TEST_NAME, TICKET_ID


def handoff(**changes: Any) -> dict[str, Any]:
    return {
        "ticketId": TICKET_ID,
        "outcome": "fixed",
        "summary": "Fixed.",
        "acceptanceCriteria": [],
        "evidenceSourceIds": [],
        "hypothesis": "",
        "reproduction": {"steps": [], "regressionTest": {"file": TEST_FILE, "name": TEST_NAME}},
        "changedFiles": [],
        "checks": [],
        "review": None,
        "unresolvedConcerns": [],
        "missingInformation": [],
        **changes,
    }


def test_valid_handoff() -> None:
    parsed = parse_handoff(json.dumps(handoff()), TICKET_ID)
    assert (parsed.outcome, parsed.regression_test_file) == ("fixed", TEST_FILE)


@pytest.mark.parametrize(
    "changes",
    [
        {"outcome": "passed"},
        {"summary": ""},
        {"ticketId": RUN_ID},
        {"extra": 1},
        {"checks": "all"},
        {"review": {"verdict": "lgtm", "concerns": []}},
        {"reproduction": {"steps": [], "regressionTest": None}},
        {"summary": "x" * 2_001},
    ],
)
def test_invalid_handoffs_are_rejected(changes: dict[str, Any]) -> None:
    with pytest.raises(HandoffError):
        parse_handoff(json.dumps(handoff(**changes)), TICKET_ID)


@pytest.mark.parametrize("raw", [None, "", "not json", "[]"])
def test_missing_or_malformed_handoff(raw: str | None) -> None:
    with pytest.raises(HandoffError):
        parse_handoff(raw, TICKET_ID)


def test_claude_runner_needs_credentials_and_is_never_swapped_for_the_fixture(
    config: WorkerConfig,
) -> None:
    box = DockerSandbox("image")
    claude = replace(config, runner="claude", fixture_bug="B1")
    with pytest.raises(ConfigError, match="ANTHROPIC_API_KEY"):
        create_runner(claude, box)
    with pytest.raises(ConfigError, match="ANTHROPIC_API_KEY"):
        create_runner(replace(claude, anthropic_api_key="k"), box)
    ready = replace(claude, anthropic_api_key="k", mcp_token="t")
    assert isinstance(create_runner(ready, box), ClaudeRunner)
    with pytest.raises(ConfigError, match="PATCHDESK_FIXTURE_BUG"):
        create_runner(replace(config, fixture_bug=None), box)
    with pytest.raises(ConfigError, match="unknown"):
        create_runner(replace(config, fixture_bug="B99"), box)


def test_fixture_runner_is_labeled_and_writes_a_valid_handoff(
    config: WorkerConfig, target: Path
) -> None:
    runner = FixtureRunner("unreproducible")
    assert runner.name.startswith("fixture")
    commit = co.head_commit(target)
    checkout = co.prepare_checkout(target, config.runs_dir, RUN_ID, "patchdesk/x", commit)
    usage = runner.run(checkout, {"ticket": {"id": TICKET_ID}})
    assert usage.model_ids == []
    parsed = parse_handoff(co.read_handoff(checkout), TICKET_ID)
    assert parsed.outcome == "needs_information"
    assert "Fixture runner" in parsed.summary


def test_worker_token_is_required_and_long_enough(target: Path) -> None:
    env = {"PATCHDESK_TARGET_REPO_PATH": str(target)}
    with pytest.raises(ConfigError):
        WorkerConfig.from_env(env)
    with pytest.raises(ConfigError):
        WorkerConfig.from_env({**env, "PATCHDESK_WORKER_TOKEN": "short"})
