"""Runners produce a change and a handoff in the checkout. They never decide whether it worked.

`fixture` replays a seeded bug's answer key and is always labeled as a fixture.
`claude` (Claude Code in a container) is planned and refused until it exists.
"""

from __future__ import annotations

import json
import re
import shutil
from dataclasses import dataclass, field
from typing import Any, Protocol

from .checkout import Checkout, apply_patch
from .config import REPO_ROOT, ConfigError, WorkerConfig

ANSWER_KEY = REPO_ROOT / "evals" / "seeded-bugs"
#: PATCHDESK_FIXTURE_BUG value that exercises the needs_information path.
UNREPRODUCIBLE = "unreproducible"


@dataclass(frozen=True)
class RunnerResult:
    model_ids: list[str] = field(default_factory=list)
    input_tokens: int | None = None
    output_tokens: int | None = None
    cost_usd: float | None = None


class Runner(Protocol):
    @property
    def name(self) -> str: ...

    def run(self, checkout: Checkout, context: dict[str, Any]) -> RunnerResult: ...


class FixtureRunner:
    """FIXTURE: applies a known fix. It investigates nothing and calls no model."""

    name = "fixture-answer-key"

    def __init__(self, bug: str) -> None:
        self.bug = bug
        self.test_name = ""
        if bug == UNREPRODUCIBLE:
            return
        if not re.fullmatch(r"B\d+", bug):
            raise ConfigError(f"PATCHDESK_FIXTURE_BUG must be a bug ID or '{UNREPRODUCIBLE}'")
        bugs = json.loads((ANSWER_KEY / "bugs.json").read_text(encoding="utf8"))
        names = {item["id"]: str(item["testName"]) for item in bugs}
        if bug not in names:
            raise ConfigError(f"PATCHDESK_FIXTURE_BUG: unknown seeded bug {bug}")
        self.test_name = names[bug]

    def run(self, checkout: Checkout, context: dict[str, Any]) -> RunnerResult:
        ticket_id = context["ticket"]["id"]
        if self.bug == UNREPRODUCIBLE:
            self._write_handoff(
                checkout,
                ticket_id,
                outcome="needs_information",
                summary="Fixture runner: simulated a ticket that cannot be reproduced.",
                missing=["Exact steps that trigger the problem"],
            )
            return RunnerResult()
        test_file = f"tests/seeded-{self.bug}.test.ts"
        shutil.copyfile(ANSWER_KEY / "repro" / f"{self.bug}.test.ts", checkout.path / test_file)
        apply_patch(checkout.path, ANSWER_KEY / "fixes" / f"{self.bug}.patch")
        self._write_handoff(
            checkout,
            ticket_id,
            outcome="fixed",
            summary=f"Fixture runner: applied the answer key for seeded bug {self.bug}.",
            test={"file": test_file, "name": self.test_name},
        )
        return RunnerResult()

    def _write_handoff(
        self,
        checkout: Checkout,
        ticket_id: str,
        *,
        outcome: str,
        summary: str,
        test: dict[str, str] | None = None,
        missing: list[str] | None = None,
    ) -> None:
        handoff: dict[str, Any] = {
            "ticketId": ticket_id,
            "outcome": outcome,
            "summary": summary,
            "acceptanceCriteria": [],
            "evidenceSourceIds": [],
            "hypothesis": "",
            "reproduction": {"steps": [], "regressionTest": test},
            "changedFiles": [test["file"]] if test else [],
            "checks": [],
            "review": None,
            "unresolvedConcerns": ["Fixture run: no agent investigated this ticket."],
            "missingInformation": missing or [],
        }
        path = checkout.path / ".patchdesk" / "handoff.json"
        path.write_text(json.dumps(handoff, indent=2), encoding="utf8")


def create_runner(config: WorkerConfig) -> Runner:
    if config.runner == "fixture":
        if config.fixture_bug is None:
            raise ConfigError("PATCHDESK_RUNNER=fixture needs PATCHDESK_FIXTURE_BUG")
        return FixtureRunner(config.fixture_bug)
    raise ConfigError(
        "PATCHDESK_RUNNER=claude is not implemented yet. Set PATCHDESK_RUNNER=fixture "
        "to use the labeled fixture runner."
    )
