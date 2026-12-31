from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from patchdesk_worker import claude_runner as cr
from patchdesk_worker.checkout import Checkout
from patchdesk_worker.config import ConfigError
from patchdesk_worker.transcript import (
    GatewayUsage,
    Transcript,
    parse_gateway_log,
    parse_transcript,
    reviewer_verdict,
)

from .conftest import TICKET_ID, make_result

LIMITS = {"wallClockSeconds": 900, "maxTurns": 60, "maxBudgetUsd": 3, "tokenBudget": 200_000}
OK = Transcript(subtype="success", mcp_connected=True)


def lines(*events: dict[str, Any]) -> str:
    return "\n".join(json.dumps(event) for event in events)


def review_events(output: str, *, is_error: bool = False) -> list[dict[str, Any]]:
    call = {
        "type": "tool_use",
        "id": "t1",
        "name": "Agent",
        "input": {"subagent_type": "patch-reviewer"},
    }
    reply = {
        "type": "tool_result",
        "tool_use_id": "t1",
        "is_error": is_error,
        "content": [{"type": "text", "text": output}],
    }
    return [
        {"type": "assistant", "parent_tool_use_id": None, "message": {"content": [call]}},
        {
            "type": "user",
            "parent_tool_use_id": None,
            "message": {"content": [reply]},
            "tool_use_result": {"totalDurationMs": 1200, "totalTokens": 345},
        },
    ]


def test_limits_and_permissions_do_not_depend_on_the_ticket() -> None:
    command = cr.claude_command(TICKET_ID, "model", LIMITS)
    joined = " ".join(command)
    assert command[:3] == ["timeout", "--kill-after=10", "900"]
    for flag in (
        "--max-turns 60",
        "--max-budget-usd 3",
        "--permission-mode dontAsk",
        "--strict-mcp-config",
        "--setting-sources project",
    ):
        assert flag in joined
    assert "skip-permissions" not in joined and "bypassPermissions" not in joined
    assert "WebFetch" not in joined and "WebSearch" not in joined


def test_variants_only_remove_tools_and_say_so() -> None:
    full = cr.allowed_tools("full")
    assert full == list(cr.ALLOWED_TOOLS)
    assert set(full) - set(cr.allowed_tools("no-skill")) == {"Skill(resolve-ticket)"}
    assert set(full) - set(cr.allowed_tools("no-reviewer")) == {"Agent(patch-reviewer)"}
    for variant in cr.REMOVED_TOOLS:
        assert set(cr.allowed_tools(variant)) <= set(full)

    plain = cr.claude_command(TICKET_ID, "model", LIMITS, "no-skill")
    prompt = plain[plain.index("--print") + 1]
    assert TICKET_ID in prompt and "/resolve-ticket" not in prompt
    assert '"regressionTest"' in prompt  # the handoff format comes from the skill itself
    assert "skip the independent review" in cr.system_prompt("no-reviewer")
    assert cr.system_prompt("full") == cr.SYSTEM_PROMPT


@pytest.mark.parametrize(
    ("variant", "missing"),
    [
        ("full", None),
        ("no-skill", "skills/resolve-ticket/SKILL.md"),
        ("no-reviewer", "agents/patch-reviewer.md"),
    ],
)
def test_variants_leave_out_only_their_own_piece(
    tmp_path: Path, variant: str, missing: str | None
) -> None:
    checkout = Checkout(tmp_path, tmp_path / "git", tmp_path, "0" * 40, "b")
    cr.install_agent_tooling(checkout, variant)
    pieces = [
        "skills/resolve-ticket/SKILL.md",
        "agents/patch-reviewer.md",
        "agents/bug-investigator.md",
    ]
    assert [p for p in pieces if not (tmp_path / ".claude" / p).exists()] == (
        [missing] if missing else []
    )


def test_agent_environment_has_only_placeholders() -> None:
    env = cr.agent_environment("model")
    assert env["ANTHROPIC_API_KEY"] == "held-by-the-gateway"
    assert not any("TOKEN" in key or "GITHUB" in key for key in env)


def test_localhost_is_translated_for_containers() -> None:
    assert cr.container_url("http://localhost:3000") == "http://host.docker.internal:3000"
    assert cr.container_url("https://api.anthropic.com") == "https://api.anthropic.com"


def test_transcript_records_subagents_cost_and_denials() -> None:
    parsed = parse_transcript(
        lines(
            {
                "type": "system",
                "subtype": "init",
                "mcp_servers": [{"name": "patchdesk", "status": "connected"}],
            },
            *review_events("- **Verdict:** `approve`\n- **Findings:** No findings"),
            {
                "type": "result",
                "subtype": "success",
                "is_error": False,
                "total_cost_usd": 0.5,
                "num_turns": 9,
                "permission_denials": [{"tool_name": "Write"}],
            },
        )
        + "\nnot json"
    )
    assert parsed.finished and parsed.mcp_connected
    assert (parsed.cost_usd, parsed.turns, parsed.denied_tools) == (0.5, 9, ["Write"])
    [subagent] = parsed.subagents
    assert (subagent.type, subagent.duration_ms, subagent.total_tokens) == (
        "patch-reviewer",
        1200,
        345,
    )
    assert reviewer_verdict(parsed) == "approve"


@pytest.mark.parametrize(
    ("output", "expected"),
    [
        ("**Verdict:** `changes_requested`", "changes_requested"),
        ("Verdict: approve", "approve"),
        ("Looks good to me", None),
        ("Verdict: approve\nVerdict: changes_requested", None),
        ("", None),
    ],
)
def test_only_a_clear_reviewer_verdict_counts(output: str, expected: str | None) -> None:
    assert reviewer_verdict(parse_transcript(lines(*review_events(output)))) == expected


def test_background_reviewer_counts_only_once_it_finishes() -> None:
    launched = review_events("Async agent launched. Verdict: approve")
    launched[1]["tool_use_result"] = {"isAsync": True, "status": "async_launched"}
    assert reviewer_verdict(parse_transcript(lines(*launched))) is None
    done = {
        "type": "system",
        "subtype": "task_notification",
        "tool_use_id": "t1",
        "status": "completed",
        "summary": "**Verdict:** `changes_requested`",
        "usage": {"total_tokens": 1100, "duration_ms": 51},
    }
    parsed = parse_transcript(lines(*launched, done))
    assert reviewer_verdict(parsed) == "changes_requested"
    assert (parsed.subagents[0].duration_ms, parsed.subagents[0].total_tokens) == (51, 1100)


def test_cost_is_not_reported_when_the_price_is_unknown() -> None:
    result = {"type": "result", "subtype": "success", "total_cost_usd": 0.06}
    guessed = {**result, "modelUsage": {"m": {"costBasis": "unknown"}}}
    assert parse_transcript(lines(guessed)).cost_usd is None
    assert parse_transcript(lines(result)).cost_usd == 0.06


def test_failed_or_missing_reviewer_has_no_verdict() -> None:
    failed = review_events("Verdict: approve", is_error=True)
    assert reviewer_verdict(parse_transcript(lines(*failed))) is None
    assert reviewer_verdict(parse_transcript("")) is None


@pytest.mark.parametrize(
    ("result", "transcript", "usage", "code"),
    [
        (make_result(0), OK, GatewayUsage(), None),
        (make_result(0), OK, GatewayUsage(budget_exhausted=True), "token_budget"),
        (make_result(124), OK, GatewayUsage(), "wall_clock_limit"),
        (make_result(None, timed_out=True), Transcript(), GatewayUsage(), "wall_clock_limit"),
        (make_result(1), Transcript(), GatewayUsage(), "agent_crashed"),
        (make_result(1), Transcript(subtype="error_max_turns"), GatewayUsage(), "turn_limit"),
        (make_result(1), Transcript(subtype="error_max_budget_usd"), GatewayUsage(), "cost_limit"),
        # Claude Code reports API errors as subtype "success" with is_error set.
        (make_result(1), Transcript("success", is_error=True), GatewayUsage(), "agent_error"),
        (make_result(0), Transcript("success"), GatewayUsage(), "mcp_unavailable"),
    ],
)
def test_every_way_a_run_can_be_cut_short_is_a_failure(
    result: Any, transcript: Transcript, usage: GatewayUsage, code: str | None
) -> None:
    reason = cr.failure_reason(result, transcript, usage)
    assert (reason[0] if reason else None) == code


def test_gateway_log_ignores_failed_models_and_junk() -> None:
    log = lines(
        {"kind": "model", "status": 200, "model": "a", "usage": {"input": 1, "output": 2}},
        {"kind": "model", "status": 529, "model": "b", "usage": {"input": 0, "output": 0}},
        {"kind": "denied", "method": "GET", "target": "model", "path": "/x"},
    )
    usage = parse_gateway_log(log + "\ngarbage")
    assert (usage.models, usage.input, usage.output) == (["a"], 1, 2)
    assert usage.denied == ["GET model/x"]


@pytest.mark.parametrize("version", ["", "26.1.4", "27.5.1", "unknown"])
def test_engines_that_would_expose_the_host_are_refused(version: str) -> None:
    with pytest.raises(ConfigError, match="Docker Engine 28"):
        cr.require_docker_engine(version)


@pytest.mark.parametrize("version", ["28.0.4\n", "29.8.1", "30.0.0-rc.1"])
def test_engines_that_isolate_the_network_are_accepted(version: str) -> None:
    cr.require_docker_engine(version)
