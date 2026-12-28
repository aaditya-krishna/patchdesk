"""Reads Claude Code's stream-json output and the gateway's request log.

The transcript comes from inside the agent container, so it is used for
diagnosis and for the reviewer's text. Token counts, models, and budget
decisions come from the gateway log, which the agent cannot write to.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

_VERDICT = re.compile(r"verdict[\s:*`]*(approve|changes_requested)\b", re.IGNORECASE)


@dataclass
class Subagent:
    type: str
    #: None when Claude Code did not report it. Never estimated.
    duration_ms: int | None = None
    total_tokens: int | None = None
    completed: bool = False
    output: str = ""


@dataclass
class Transcript:
    subtype: str | None = None
    is_error: bool = False
    result: str = ""
    #: Claude Code's own estimate. None when it has no price for a model it used.
    cost_usd: float | None = None
    turns: int | None = None
    mcp_connected: bool = False
    denied_tools: list[str] = field(default_factory=list)
    subagents: list[Subagent] = field(default_factory=list)

    @property
    def finished(self) -> bool:
        return self.subtype is not None


@dataclass
class GatewayUsage:
    input: int = 0
    cache_write: int = 0
    cache_read: int = 0
    output: int = 0
    models: list[str] = field(default_factory=list)
    denied: list[str] = field(default_factory=list)
    budget_exhausted: bool = False


def _json_lines(text: str) -> Iterator[dict[str, Any]]:
    for line in text.splitlines():
        try:
            value = json.loads(line)
        except ValueError:
            continue
        if isinstance(value, dict):
            yield value


def _blocks(event: dict[str, Any]) -> list[dict[str, Any]]:
    message = event.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    return [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []


def _text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(str(b.get("text", "")) for b in content if isinstance(b, dict))
    return ""


def _number(value: Any) -> int | None:
    return int(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


def parse_transcript(text: str) -> Transcript:
    parsed = Transcript()
    pending: dict[str, Subagent] = {}
    started: dict[str, Subagent] = {}
    for event in _json_lines(text):
        kind = event.get("type")
        if kind == "system" and event.get("subtype") == "init":
            servers = event.get("mcp_servers")
            parsed.mcp_connected = isinstance(servers, list) and any(
                isinstance(s, dict)
                and s.get("name") == "patchdesk"
                and s.get("status") == "connected"
                for s in servers
            )
        elif kind == "system" and event.get("subtype") == "task_notification":
            background = started.get(str(event.get("tool_use_id")))
            if background is not None:
                background.completed = event.get("status") == "completed"
                background.output = str(event.get("summary") or "")
                counts = event.get("usage")
                if isinstance(counts, dict):
                    background.duration_ms = _number(counts.get("duration_ms"))
                    background.total_tokens = _number(counts.get("total_tokens"))
        elif kind == "assistant" and event.get("parent_tool_use_id") is None:
            for block in _blocks(event):
                if block.get("type") == "tool_use" and block.get("name") in ("Agent", "Task"):
                    details = block.get("input")
                    name = details.get("subagent_type") if isinstance(details, dict) else None
                    subagent = Subagent(type=str(name or "unknown"))
                    pending[str(block.get("id"))] = started[str(block.get("id"))] = subagent
                    parsed.subagents.append(subagent)
        elif kind == "user" and event.get("parent_tool_use_id") is None:
            extra = event.get("tool_use_result")
            for block in _blocks(event):
                finished = pending.pop(str(block.get("tool_use_id")), None)
                if finished is None:
                    continue
                if isinstance(extra, dict) and extra.get("isAsync") is True:
                    continue  # only launched; a task_notification carries the result
                finished.completed = block.get("is_error") is not True
                finished.output = _text(block.get("content"))
                if isinstance(extra, dict):
                    finished.duration_ms = _number(extra.get("totalDurationMs"))
                    finished.total_tokens = _number(extra.get("totalTokens"))
        elif kind == "result":
            parsed.subtype = str(event.get("subtype"))
            parsed.is_error = event.get("is_error") is True
            parsed.result = str(event.get("result") or "")
            cost = event.get("total_cost_usd")
            per_model = event.get("modelUsage")
            guessed = isinstance(per_model, dict) and any(
                isinstance(item, dict) and item.get("costBasis") == "unknown"
                for item in per_model.values()
            )
            if isinstance(cost, int | float) and not guessed:
                parsed.cost_usd = float(cost)
            parsed.turns = _number(event.get("num_turns"))
            denials = event.get("permission_denials")
            if isinstance(denials, list):
                parsed.denied_tools = [
                    str(d.get("tool_name")) for d in denials if isinstance(d, dict)
                ]
    return parsed


def reviewer_verdict(transcript: Transcript) -> str | None:
    """The last patch-reviewer's own verdict, not the main agent's account of it."""
    reviews = [s for s in transcript.subagents if s.type == "patch-reviewer"]
    if not reviews or not reviews[-1].completed:
        return None
    verdicts = {match.lower() for match in _VERDICT.findall(reviews[-1].output)}
    return verdicts.pop() if len(verdicts) == 1 else None


def parse_gateway_log(text: str) -> GatewayUsage:
    usage = GatewayUsage()
    for entry in _json_lines(text):
        kind = entry.get("kind")
        if kind == "model":
            counts = entry.get("usage") or {}
            usage.input += counts.get("input", 0)
            usage.cache_write += counts.get("cacheWrite", 0)
            usage.cache_read += counts.get("cacheRead", 0)
            usage.output += counts.get("output", 0)
            model = str(entry.get("model"))
            if entry.get("status") == 200 and model not in usage.models:
                usage.models.append(model)
        elif kind == "denied":
            usage.denied.append(f"{entry.get('method')} {entry.get('target')}{entry.get('path')}")
        elif kind == "budget_exhausted":
            usage.budget_exhausted = True
    return usage
