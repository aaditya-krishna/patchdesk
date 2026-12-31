"""Opens draft pull requests on the demo repository. Trusted layer only.

This is the only module that uses the GitHub token. It never reaches the
runner, a container, a command line, or a log. Nothing here can merge, mark a
PR ready, force-push, or push to any branch except the run's own.

API reference checked 2026-12-28: https://docs.github.com/en/rest/pulls/pulls
"""

from __future__ import annotations

import base64
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from . import checkout as co
from .process import run

API_VERSION = "2026-03-10"
REQUEST_TIMEOUT_SECONDS = 30
BRANCH_PATTERN = re.compile(r"patchdesk/run-[0-9a-f]{8}")
REPO_PATTERN = re.compile(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+")
MAX_BODY_CHARS = 60_000  # GitHub rejects bodies over 65,536 characters


class PublishError(Exception):
    """The draft PR could not be opened. The verified change is still stored on the run."""


@dataclass(frozen=True)
class DraftRequest:
    run_id: str
    ticket_id: str
    ticket_title: str
    branch: str
    base_commit: str
    summary: str
    reproduction_steps: list[str]
    changed_files: list[str]
    #: (check name, outcome, reason) exactly as verified by the worker.
    checks: list[tuple[str, str, str]]
    unresolved_concerns: list[str]
    runner: str


@dataclass(frozen=True)
class PullRequest:
    url: str
    number: int


class Publisher(Protocol):
    def publish(
        self, request: DraftRequest, target: Path, run_dir: Path, patch: Path
    ) -> PullRequest: ...


def _fence(text: str) -> str:
    """Untrusted text as a code block, where @mentions, #references, and markup do nothing."""
    longest = max((len(match) for match in re.findall(r"`+", text)), default=0)
    fence = "`" * max(3, longest + 1)
    return f"{fence}text\n{text}\n{fence}"


def pr_title(request: DraftRequest) -> str:
    title = " ".join(request.ticket_title.split())
    # A zero-width space stops "@name" and "fixes #1" from notifying people or closing issues.
    title = re.sub(r"([@#])", "\\1\u200b", title)
    return f"[PatchDesk] {title}"[:200]


def pr_body(request: DraftRequest) -> str:
    steps = "\n".join(f"{i}. {step}" for i, step in enumerate(request.reproduction_steps, 1))
    checks = "\n".join(f"{name}: {outcome} ({why})" for name, outcome, why in request.checks)
    concerns = "\n".join(f"- {item}" for item in request.unresolved_concerns)
    sections = [
        "Draft opened by PatchDesk for a developer to review. PatchDesk never merges.",
        f"- Ticket: `{request.ticket_id}`\n- Run: `{request.run_id}`\n"
        f"- Runner: `{request.runner}`\n- Base commit: `{request.base_commit}`",
        f"## Summary\n\n{_fence(request.summary)}",
        f"## Reproduction steps\n\n{_fence(steps or 'None recorded.')}",
        f"## Changed files\n\n{_fence(chr(10).join(request.changed_files))}",
        f"## Test results\n\nRun by the PatchDesk worker in a clean clone.\n\n{_fence(checks)}",
        f"## Unresolved concerns\n\n{_fence(concerns or 'None recorded.')}",
    ]
    body = "\n\n".join(sections)
    if len(body) > MAX_BODY_CHARS:
        raise PublishError(f"the PR description is longer than {MAX_BODY_CHARS} characters")
    return body


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Following a redirect would send the token to wherever it points."""

    def redirect_request(self, *_: Any) -> None:
        return None


class GitHubPublisher:
    def __init__(
        self,
        token: str,
        repo: str,
        *,
        api_url: str = "https://api.github.com",
        remote_url: str | None = None,
    ) -> None:
        if not REPO_PATTERN.fullmatch(repo):
            raise ValueError("PATCHDESK_GITHUB_REPO must look like owner/name")
        self.repo = repo
        self._token = token
        self._api_url = api_url
        self._remote_url = remote_url or f"https://github.com/{repo}.git"
        self._opener = urllib.request.build_opener(_NoRedirect())

    # --- plumbing ---

    def _redact(self, text: str) -> str:
        return text.replace(self._token, "[redacted]").replace(self._basic(), "[redacted]")

    def _basic(self) -> str:
        return base64.b64encode(f"x-access-token:{self._token}".encode()).decode()

    def _api(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        request = urllib.request.Request(  # noqa: S310 - the URL is fixed in __init__
            f"{self._api_url}/repos/{self.repo}{path}",
            data=None if body is None else json.dumps(body).encode("utf8"),
            method=method,
            headers={
                "Authorization": f"Bearer {self._token}",
                "Accept": "application/vnd.github+json",
                "Content-Type": "application/json",
                "User-Agent": "patchdesk-worker",
                "X-GitHub-Api-Version": API_VERSION,
            },
        )
        try:
            with self._opener.open(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf8", "replace")[:500]
            raise PublishError(
                self._redact(f"GitHub {method} {path.split('?')[0]}: HTTP {error.code} {detail}")
            ) from error
        except (OSError, ValueError) as error:
            raise PublishError(self._redact(f"GitHub {method} failed: {error}")) from error

    def _git(self, args: list[str], cwd: Path, *, remote: bool = False) -> str:
        env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
        if remote:
            # Passed through the environment, so the token is not in argv or .git/config.
            settings = [
                ("credential.helper", ""),
                ("http.https://github.com/.extraHeader", f"Authorization: Basic {self._basic()}"),
            ]
            env["GIT_CONFIG_COUNT"] = str(len(settings))
            for index, (key, value) in enumerate(settings):
                env[f"GIT_CONFIG_KEY_{index}"] = key
                env[f"GIT_CONFIG_VALUE_{index}"] = value
        result = run(["git", *args], cwd=cwd, env=env, timeout_seconds=120)
        if not result.ok:
            reason = result.stderr.strip() or result.start_error or "timed out"
            raise PublishError(self._redact(f"git {args[0]} failed: {reason}"))
        return result.stdout

    # --- publishing ---

    def check_access(self) -> None:
        """Finds a bad token or a renamed repository before a paid run, not after it."""
        found = self._api("GET", "")
        name = found.get("full_name") if isinstance(found, dict) else None
        if not isinstance(name, str) or name.lower() != self.repo.lower():
            raise PublishError(f"PATCHDESK_GITHUB_REPO is {self.repo}, but GitHub reports {name}")

    def publish(
        self, request: DraftRequest, target: Path, run_dir: Path, patch: Path
    ) -> PullRequest:
        """Pushes the run's branch and opens its draft PR. Safe to repeat for the same change."""
        if not BRANCH_PATTERN.fullmatch(request.branch):
            raise PublishError(f"refusing to push to branch {request.branch}")
        title, body = pr_title(request), pr_body(request)
        base = self._api("GET", "").get("default_branch")
        if not isinstance(base, str) or not base:
            raise PublishError("GitHub did not report a default branch")

        repo = self._commit(request, target, run_dir, patch)
        self._require_base_on_github(repo, base, request.base_commit)
        commit = co.head_commit(repo)
        self._push_once(repo, request.branch, commit)
        existing = self._find_existing(request.branch)
        if existing is not None:
            return existing
        created = self._api(
            "POST",
            "/pulls",
            {
                "title": title,
                "head": request.branch,
                "base": base,
                "body": body,
                "draft": True,
            },
        )
        return self._pull_request(created)

    def _commit(self, request: DraftRequest, target: Path, run_dir: Path, patch: Path) -> Path:
        """Commits the verified patch in a fresh clone that no target code has run in.

        Author and dates are fixed, so the same change always gives the same
        commit and a retry can recognize a branch it already pushed.
        """
        repo = co.clone_at(target, run_dir / "publish", request.base_commit)
        co.apply_patch(repo, patch)
        self._git(["add", "--all"], repo)
        date = self._git(["show", "-s", "--format=%cI", request.base_commit], repo).strip()
        settings = {
            "user.name": "PatchDesk",
            "user.email": "patchdesk@users.noreply.github.com",
            "commit.gpgSign": "false",
            "core.hooksPath": os.devnull,
        }
        flags = [item for key, value in settings.items() for item in ("-c", f"{key}={value}")]
        message = f"PatchDesk: proposed fix\n\nTicket: {request.ticket_id}\nRun: {request.run_id}\n"
        env_date = {"GIT_AUTHOR_DATE": date, "GIT_COMMITTER_DATE": date}
        result = run(
            ["git", *flags, "commit", "--quiet", "-m", message],
            cwd=repo,
            env={**os.environ, **env_date},
            timeout_seconds=120,
        )
        if not result.ok:
            raise PublishError(f"git commit failed: {result.stderr.strip()}")
        return repo

    def _require_base_on_github(self, repo: Path, base: str, base_commit: str) -> None:
        """Otherwise the push would also publish the target's unpushed local commits."""
        ref = f"refs/heads/{base}"
        self._git(["fetch", "--quiet", "--no-tags", self._remote_url, ref], repo, remote=True)
        args = ["git", "merge-base", "--is-ancestor", base_commit, "FETCH_HEAD"]
        if not run(args, cwd=repo, timeout_seconds=60).ok:
            raise PublishError(f"target commit {base_commit[:12]} is not on {self.repo}'s {base}")

    def _push_once(self, repo: Path, branch: str, commit: str) -> None:
        ref = f"refs/heads/{branch}"
        listed = self._git(["ls-remote", self._remote_url, ref], repo, remote=True).split()
        if not listed:
            # No force: if the branch appeared in the meantime, Git rejects this.
            self._git(["push", "--quiet", self._remote_url, f"HEAD:{ref}"], repo, remote=True)
        elif listed[0] != commit:
            raise PublishError(f"{branch} already exists on GitHub with different content")

    def _find_existing(self, branch: str) -> PullRequest | None:
        owner = self.repo.split("/")[0]
        query = urllib.parse.urlencode({"head": f"{owner}:{branch}", "state": "all"})
        found = self._api("GET", f"/pulls?{query}")
        if not isinstance(found, list):
            raise PublishError("GitHub returned an unexpected pull request list")
        if not found:
            return None
        if found[0].get("state") != "open":
            raise PublishError(f"a pull request for {branch} was already closed")
        return self._pull_request(found[0])

    def _pull_request(self, data: Any) -> PullRequest:
        url = data.get("html_url") if isinstance(data, dict) else None
        number = data.get("number") if isinstance(data, dict) else None
        if not isinstance(url, str) or not isinstance(number, int):
            raise PublishError("GitHub returned an unexpected pull request")
        if data.get("draft") is not True:
            raise PublishError(f"pull request {url} is not a draft")
        return PullRequest(url, number)
