from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from patchdesk_worker.config import WorkerConfig
from patchdesk_worker.jobs import LeaseLostError, PatchDeskClient
from patchdesk_worker.process import ProcessResult, git

RUN_ID = "11111111-1111-4111-8111-111111111111"
TICKET_ID = "22222222-2222-4222-8222-222222222222"
TEST_FILE = "tests/bug.test.ts"
TEST_NAME = "seeded bug"


def make_result(
    exit_code: int | None = 0, stdout: str = "", *, timed_out: bool = False
) -> ProcessResult:
    return ProcessResult(["cmd"], exit_code, stdout, "", timed_out)


def check_output(outcome: str, *, test_status: str | None = None, **counts: int) -> ProcessResult:
    """What run-check.ts prints, with its matching exit code."""
    status = test_status or outcome
    default = {"passed": int(status == "passed"), "failed": int(status == "failed")}
    report = {**default, **counts, "tests": [{"name": f"suite {TEST_NAME}", "status": status}]}
    body = {"outcome": outcome, "reason": f"mock {outcome}", "report": report}
    return make_result({"passed": 0, "failed": 1, "not_run": 2}[outcome], json.dumps(body))


@pytest.fixture
def target(tmp_path: Path) -> Path:
    """A real Git repository standing in for the target application."""
    repo = tmp_path / "target"
    (repo / "src").mkdir(parents=True)
    (repo / "tests").mkdir()
    (repo / ".gitattributes").write_text("* text=auto eol=lf\n")
    (repo / "src" / "app.ts").write_text("export const value = 'bug';\n", newline="\n")
    (repo / "package.json").write_text("{}\n", newline="\n")
    git(["init", "--quiet", "-b", "main"], cwd=repo)
    git(["add", "."], cwd=repo)
    identity = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"]
    git([*identity, "commit", "--quiet", "-m", "base"], cwd=repo)
    return repo


@pytest.fixture
def config(tmp_path: Path, target: Path) -> WorkerConfig:
    return WorkerConfig.from_env(
        {
            "PATCHDESK_WORKER_TOKEN": "t" * 32,
            "PATCHDESK_TARGET_REPO_PATH": str(target),
            "PATCHDESK_RUNS_DIR": str(tmp_path / "runs"),
            "PATCHDESK_RUNNER": "fixture",
        }
    )


@pytest.fixture
def claim() -> dict[str, Any]:
    return {
        "run": {
            "id": RUN_ID,
            "ticketId": TICKET_ID,
            "attempt": 1,
            "branchName": "patchdesk/run-11111111",
        },
        "context": {
            "ticket": {"id": TICKET_ID, "title": "t", "body": "b"},
            "limits": {
                "editablePaths": ["src/", "tests/"],
                "forbiddenPaths": [".github/", "package.json"],
            },
        },
    }


class MockClient(PatchDeskClient):
    """MOCK of the PatchDesk internal API: records calls, never touches the network."""

    def __init__(self) -> None:
        super().__init__("http://mock.invalid", "t" * 32, "worker-test")
        self.steps: dict[str, dict[str, Any]] = {}
        self.artifacts: dict[str, str] = {}
        self.completions: list[dict[str, Any]] = []
        self.refuse_success = False
        self.lose_lease_at: str | None = None

    def heartbeat(self, run_id: str, lease_seconds: int) -> None:
        return None

    def put_step(self, run_id: str, step: dict[str, Any]) -> None:
        if step["key"] == self.lose_lease_at:
            raise LeaseLostError("lease lost")
        self.steps[step["key"]] = step

    def put_artifact(
        self, run_id: str, kind: str, name: str, content: str, content_type: str
    ) -> None:
        self.artifacts[f"{kind}/{name}"] = content

    def complete(self, run_id: str, result: dict[str, Any]) -> None:
        self.completions.append(result)
        if self.refuse_success and result["state"] == "review_required":
            raise LeaseLostError("Checks do not support review_required")


@pytest.fixture
def client() -> MockClient:
    return MockClient()
