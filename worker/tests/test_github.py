"""Draft PR creation against a MOCK GitHub: a local HTTP server and a local bare repository.

Git pushes and HTTP requests are real; nothing here contacts github.com.
"""

from __future__ import annotations

import json
import re
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field, replace
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

import pytest

from patchdesk_worker import checkout as co
from patchdesk_worker import github, process
from patchdesk_worker.__main__ import create_publisher
from patchdesk_worker.config import REPO_ROOT, ConfigError, WorkerConfig
from patchdesk_worker.process import ProcessResult, git

from .conftest import RUN_ID, TICKET_ID

TOKEN = "mock-token-value"
BRANCH = "patchdesk/run-11111111"


@dataclass
class MockGitHub:
    url: str = ""
    pulls: list[dict[str, Any]] = field(default_factory=list)
    requests: list[tuple[str, str, dict[str, str]]] = field(default_factory=list)
    create_status: int = 201
    returns_draft: bool = True
    full_name: str = "owner/demo"


@pytest.fixture
def mock_github() -> Iterator[MockGitHub]:
    state = MockGitHub()

    class Handler(BaseHTTPRequestHandler):
        def _reply(self, status: int, body: Any) -> None:
            raw = json.dumps(body).encode()
            self.send_response(status)
            if status == 301:
                self.send_header("Location", f"{state.url}/elsewhere")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            state.requests.append(("GET", self.path, dict(self.headers)))
            if self.path.startswith("/repos/owner/demo/pulls?"):
                self._reply(200, state.pulls)
            else:
                self._reply(200, {"default_branch": "main", "full_name": state.full_name})

        def do_POST(self) -> None:
            state.requests.append(("POST", self.path, dict(self.headers)))
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if state.create_status != 201:
                self._reply(state.create_status, {"message": f"refused {TOKEN}"})
                return
            number = len(state.pulls) + 1
            url = f"https://github.com/owner/demo/pull/{number}"
            pull = {**body, "number": number, "html_url": url, "state": "open"}
            pull["draft"] = body["draft"] and state.returns_draft
            state.pulls.append(pull)
            self._reply(201, pull)

        def log_message(self, *_: Any) -> None:
            return None

    server = HTTPServer(("127.0.0.1", 0), Handler)
    state.url = f"http://127.0.0.1:{server.server_port}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield state
    server.shutdown()
    server.server_close()


@pytest.fixture
def remote(tmp_path: Path, target: Path) -> Path:
    path = tmp_path / "remote.git"
    git(["clone", "--quiet", "--bare", str(target), str(path)], cwd=tmp_path)
    return path


@pytest.fixture
def publisher(mock_github: MockGitHub, remote: Path) -> github.GitHubPublisher:
    return github.GitHubPublisher(
        TOKEN, "owner/demo", api_url=mock_github.url, remote_url=str(remote)
    )


@pytest.fixture
def patch(tmp_path: Path) -> Path:
    path = tmp_path / "change.patch"
    diff = (
        "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n"
        "-export const value = 'bug';\n+export const value = 'fixed';\n"
    )
    path.write_text(diff, newline="\n")
    return path


@pytest.fixture
def request_(target: Path) -> github.DraftRequest:
    return github.DraftRequest(
        run_id=RUN_ID,
        ticket_id=TICKET_ID,
        ticket_title="Wrong task completes",
        branch=BRANCH,
        base_commit=co.head_commit(target),
        summary="Uses the visible list.",
        reproduction_steps=["Filter by label", "Complete the first task"],
        changed_files=["src/app.ts", "tests/bug.test.ts"],
        checks=[
            ("regression-before", "failed", "expected test failed"),
            ("full-suite", "passed", "23 tests passed"),
        ],
        unresolved_concerns=[],
        runner="mock-runner",
    )


def attempt(tmp_path: Path, name: str) -> Path:
    path = tmp_path / name
    path.mkdir()
    return path


def branches(remote: Path) -> list[str]:
    return git(["for-each-ref", "--format=%(refname:short)", "refs/heads"], cwd=remote).split()


def test_opens_a_draft_with_the_evidence(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    remote: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    pull = publisher.publish(request_, target, attempt(tmp_path, "a"), patch)
    assert (pull.number, pull.url) == (1, "https://github.com/owner/demo/pull/1")
    [created] = mock_github.pulls
    assert created["draft"] is True
    assert (created["head"], created["base"]) == (BRANCH, "main")
    for text in (
        TICKET_ID,
        "1. Filter by label",
        "tests/bug.test.ts",
        "regression-before: failed",
        "full-suite: passed (23 tests passed)",
    ):
        assert text in created["body"]
    assert "'fixed'" in git(["show", f"{BRANCH}:src/app.ts"], cwd=remote)
    assert "'bug'" in git(["show", "main:src/app.ts"], cwd=remote)
    headers = mock_github.requests[0][2]
    assert headers["X-Github-Api-Version"] == github.API_VERSION


def test_startup_check_finds_a_renamed_repository(
    publisher: github.GitHubPublisher, mock_github: MockGitHub
) -> None:
    publisher.check_access()
    mock_github.full_name = "owner/renamed"
    with pytest.raises(github.PublishError, match="owner/renamed"):
        publisher.check_access()


def test_retry_reuses_the_branch_and_pull_request(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    remote: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    first = publisher.publish(request_, target, attempt(tmp_path, "a"), patch)
    second = publisher.publish(request_, target, attempt(tmp_path, "b"), patch)
    assert first == second
    assert len(mock_github.pulls) == 1
    assert sorted(branches(remote)) == ["main", BRANCH]


def test_retry_after_a_crash_between_push_and_create(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    mock_github.create_status = 500
    with pytest.raises(github.PublishError):
        publisher.publish(request_, target, attempt(tmp_path, "a"), patch)
    mock_github.create_status = 201
    assert publisher.publish(request_, target, attempt(tmp_path, "b"), patch).number == 1


def test_never_overwrites_a_branch_with_different_content(
    publisher: github.GitHubPublisher,
    request_: github.DraftRequest,
    target: Path,
    remote: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    publisher.publish(request_, target, attempt(tmp_path, "a"), patch)
    before = git(["rev-parse", BRANCH], cwd=remote)
    patch.write_text(patch.read_text().replace("'fixed'", "'other'"), newline="\n")
    with pytest.raises(github.PublishError, match="different content"):
        publisher.publish(request_, target, attempt(tmp_path, "b"), patch)
    assert git(["rev-parse", BRANCH], cwd=remote) == before


def test_closed_pull_request_is_not_replaced(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    publisher.publish(request_, target, attempt(tmp_path, "a"), patch)
    mock_github.pulls[0]["state"] = "closed"
    with pytest.raises(github.PublishError, match="already closed"):
        publisher.publish(request_, target, attempt(tmp_path, "b"), patch)
    assert len(mock_github.pulls) == 1


def test_unpushed_target_commits_are_never_published(
    publisher: github.GitHubPublisher,
    request_: github.DraftRequest,
    target: Path,
    remote: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
    git([*identity, "commit", "--quiet", "--allow-empty", "-m", "local only"], cwd=target)
    local = replace(request_, base_commit=co.head_commit(target))
    with pytest.raises(github.PublishError, match="is not on"):
        publisher.publish(local, target, attempt(tmp_path, "a"), patch)
    assert branches(remote) == ["main"]


@pytest.mark.parametrize("branch", ["main", "patchdesk/x", "patchdesk/run-11111111/../main"])
def test_only_run_branches_can_be_pushed(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    tmp_path: Path,
    patch: Path,
    branch: str,
) -> None:
    with pytest.raises(github.PublishError, match="refusing"):
        publisher.publish(replace(request_, branch=branch), target, tmp_path, patch)
    assert mock_github.requests == []


@pytest.mark.parametrize("status", [301, 403, 422])
def test_refusals_are_errors_without_the_token(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    tmp_path: Path,
    patch: Path,
    status: int,
) -> None:
    mock_github.create_status = status
    with pytest.raises(github.PublishError, match=f"HTTP {status}") as caught:
        publisher.publish(request_, target, attempt(tmp_path, "a"), patch)
    assert TOKEN not in str(caught.value)
    assert not any(path == "/elsewhere" for _, path, _ in mock_github.requests)


def test_a_pull_request_that_is_not_a_draft_is_an_error(
    publisher: github.GitHubPublisher,
    mock_github: MockGitHub,
    request_: github.DraftRequest,
    target: Path,
    tmp_path: Path,
    patch: Path,
) -> None:
    mock_github.returns_draft = False
    with pytest.raises(github.PublishError, match="not a draft"):
        publisher.publish(request_, target, attempt(tmp_path, "a"), patch)


def test_token_is_not_in_git_arguments_or_files(
    publisher: github.GitHubPublisher,
    request_: github.DraftRequest,
    target: Path,
    tmp_path: Path,
    patch: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[list[str], dict[str, str]]] = []
    real = process.run

    def record(args: list[str], **options: Any) -> ProcessResult:
        calls.append((args, options.get("env") or {}))
        return real(args, **options)

    monkeypatch.setattr(github, "run", record)
    run_dir = attempt(tmp_path, "a")
    publisher.publish(request_, target, run_dir, patch)
    secrets = (TOKEN, publisher._basic())
    assert all(secret not in " ".join(args) for args, _ in calls for secret in secrets)
    assert any(publisher._basic() in " ".join(env.values()) for _, env in calls)
    config = (run_dir / "publish" / ".git" / "config").read_text()
    assert all(secret not in config for secret in secrets)


def test_ticket_text_cannot_mention_people_or_close_issues(
    request_: github.DraftRequest,
) -> None:
    hostile = replace(
        request_,
        ticket_title="ping @octocat\nfixes #1",
        summary="```\n@octocat closes #2\n````\n<script>",
    )
    title = github.pr_title(hostile)
    assert "@octocat" not in title and "#1" not in title and "\n" not in title
    body = github.pr_body(hostile)
    assert "`````text\n```\n@octocat closes #2\n````\n<script>\n`````" in body


def test_publisher_needs_both_settings(config: WorkerConfig) -> None:
    assert create_publisher(config) is None
    with pytest.raises(ConfigError):
        create_publisher(replace(config, github_token="t"))
    with pytest.raises(ValueError):
        create_publisher(replace(config, github_token="t", github_repo="https://evil/x"))


def test_no_merge_call_exists_in_the_codebase() -> None:
    pattern = re.compile(
        r"/merge\b|/merges\b|mergePullRequest|enablePullRequestAutoMerge|markPullRequestReady"
        # `docker rm --force` removes a container; any other --force could be a force-push.
        r"|gh pr merge|(?<!\"rm\", \")--force\b|--force-with-lease"
    )
    folders = [
        "worker/patchdesk_worker",
        "worker/agent",
        "apps/web/app",
        "apps/web/lib",
        "mcp-server/src",
    ]
    files = [
        path
        for folder in folders
        for path in (REPO_ROOT / folder).rglob("*")
        if path.suffix in (".py", ".mjs", ".ts", ".tsx") and "generated" not in path.parts
    ]
    assert len(files) > 30
    assert pattern.search('["push", "--force"]') and not pattern.search('["rm", "--force", x]')
    assert [str(p) for p in files if pattern.search(p.read_text(encoding="utf8"))] == []
