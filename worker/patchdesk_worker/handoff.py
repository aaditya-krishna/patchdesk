"""Validates the agent's `.patchdesk/handoff.json`. Mirrors HandoffSchema in packages/shared.

The handoff is a claim, not evidence: the pipeline re-verifies everything it asserts.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any


class HandoffError(Exception):
    """The handoff is missing, malformed, or contradicts itself."""


@dataclass(frozen=True)
class Handoff:
    outcome: str
    summary: str
    regression_test_file: str | None
    regression_test_name: str | None
    missing_information: list[str]
    reproduction_steps: list[str]
    unresolved_concerns: list[str]
    #: "approve", "changes_requested", or None when no reviewer ran.
    review_verdict: str | None


_KEYS = {
    "ticketId",
    "outcome",
    "summary",
    "acceptanceCriteria",
    "evidenceSourceIds",
    "hypothesis",
    "reproduction",
    "changedFiles",
    "checks",
    "review",
    "unresolvedConcerns",
    "missingInformation",
}
#: field -> (max items, max characters per item)
_LISTS = {
    "acceptanceCriteria": (10, 500),
    "evidenceSourceIds": (20, 200),
    "changedFiles": (50, 500),
    "checks": (10, 500),
    "unresolvedConcerns": (30, 1_000),
    "missingInformation": (20, 500),
}


def _object(value: Any, keys: set[str], where: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise HandoffError(f"{where} must be an object")
    if set(value) != keys:
        raise HandoffError(f"{where} has wrong fields: {sorted(set(value) ^ keys)}")
    return value


def _text(value: Any, limit: int, where: str, *, allow_empty: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit or not (value or allow_empty):
        raise HandoffError(f"{where} must be text of at most {limit} characters")
    return value


def _texts(value: Any, max_items: int, limit: int, where: str) -> list[str]:
    if not isinstance(value, list) or len(value) > max_items:
        raise HandoffError(f"{where} must be a list of at most {max_items} items")
    return [_text(item, limit, f"{where}[{index}]") for index, item in enumerate(value)]


def parse_handoff(raw: str | None, ticket_id: str) -> Handoff:
    if raw is None:
        raise HandoffError("no handoff was written")
    try:
        parsed = json.loads(raw)
    except ValueError as error:
        raise HandoffError(f"handoff is not valid JSON: {error}") from error
    data = _object(parsed, _KEYS, "handoff")
    if data["ticketId"] != ticket_id:
        raise HandoffError("handoff is for a different ticket")
    outcome = data["outcome"]
    if outcome not in ("fixed", "needs_information", "failed"):
        raise HandoffError("outcome must be fixed, needs_information, or failed")
    lists = {key: _texts(data[key], *bounds, key) for key, bounds in _LISTS.items()}
    _text(data["hypothesis"], 4_000, "hypothesis", allow_empty=True)

    reproduction = _object(data["reproduction"], {"steps", "regressionTest"}, "reproduction")
    steps = _texts(reproduction["steps"], 20, 500, "reproduction.steps")
    test_file = test_name = None
    if reproduction["regressionTest"] is not None:
        test = _object(reproduction["regressionTest"], {"file", "name"}, "regressionTest")
        test_file = _text(test["file"], 500, "regressionTest.file")
        test_name = _text(test["name"], 500, "regressionTest.name")
    verdict = None
    if data["review"] is not None:
        review = _object(data["review"], {"verdict", "concerns"}, "review")
        if review["verdict"] not in ("approve", "changes_requested"):
            raise HandoffError("review.verdict must be approve or changes_requested")
        verdict = review["verdict"]
        _texts(review["concerns"], 30, 1_000, "review.concerns")
    if outcome == "fixed" and test_file is None:
        raise HandoffError("a fixed outcome needs a regression test")
    return Handoff(
        outcome=outcome,
        summary=_text(data["summary"], 2_000, "summary"),
        regression_test_file=test_file,
        regression_test_name=test_name,
        missing_information=lists["missingInformation"],
        reproduction_steps=steps,
        unresolved_concerns=lists["unresolvedConcerns"],
        review_verdict=verdict,
    )
