"""Runs one claimed investigation: checkout, runner, path policy, independent verification.

The runner's own claims never decide the result. A run is offered for review
only when, in a clean clone the runner never touched, the named regression
test fails without the patch, passes with it, and the full suite and
typecheck pass. Anything else ends in `failed` or `needs_information`.

A draft PR also needs an approving reviewer and a runner that is not a fixture.
If the PR cannot be opened, the verified change waits in `review_required`.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from . import checkout as co
from .config import WorkerConfig
from .github import DraftRequest, Publisher, PublishError, PullRequest
from .handoff import Handoff, HandoffError, parse_handoff
from .jobs import Heartbeat, LeaseLostError, PatchDeskClient, now_iso
from .process import ProcessResult
from .runner import Runner, RunnerResult
from .verify import Check, Outcome, parse_check, parse_typecheck, reproduced

log = logging.getLogger("patchdesk_worker")

#: Must stay below MAX_ARTIFACT_CHARS in packages/shared/src/runs.ts.
ARTIFACT_CHUNK = 4_000_000
MAX_TEST_FILE_BYTES = 1_000_000

VERIFY_STEPS = {
    "verify:regression-before": "Regression test without the patch (must fail)",
    "verify:regression-after": "Regression test with the patch",
    "verify:full-suite": "Full test suite with the patch",
    "verify:typecheck": "Typecheck with the patch",
}


class Sandbox(Protocol):
    def install(self, repo: Path) -> ProcessResult: ...

    def run_check(
        self, repo: Path, out_dir: Path, name: str, test_file: str | None, expect_test: str | None
    ) -> ProcessResult: ...

    def typecheck(self, repo: Path) -> ProcessResult: ...


class RunFailedError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class Step:
    status: str = "succeeded"
    outcome: Outcome | None = None
    detail: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Result:
    state: str
    summary: str
    errors: list[dict[str, str]] = field(default_factory=list)
    pull_request: PullRequest | None = None


class _Run:
    def __init__(
        self,
        claim: dict[str, Any],
        client: PatchDeskClient,
        config: WorkerConfig,
        runner: Runner,
        sandbox: Sandbox,
        lease_lost: Callable[[], str | None],
        publisher: Publisher | None = None,
    ) -> None:
        self.id: str = claim["run"]["id"]
        self.branch: str = claim["run"]["branchName"]
        self.context: dict[str, Any] = claim["context"]
        self.client = client
        self.config = config
        self.runner = runner
        self.sandbox = sandbox
        self.lease_lost = lease_lost
        self.publisher = publisher
        self.usage = RunnerResult()

    # --- reporting ---

    def _report(self, key: str, name: str, started: str, step: Step, *, done: bool) -> None:
        body: dict[str, Any] = {
            "key": key,
            "name": name,
            "status": step.status,
            "startedAt": started,
            "detail": step.detail,
        }
        if step.outcome is not None:
            body["outcome"] = step.outcome
        if done:
            body["finishedAt"] = now_iso()
        self.client.put_step(self.id, body)

    @contextmanager
    def step(self, key: str, name: str) -> Iterator[Step]:
        lost = self.lease_lost()
        if lost is not None:
            raise LeaseLostError(lost)
        log.info("run %s: %s", self.id, key)
        started = now_iso()
        self._report(key, name, started, Step(status="running"), done=False)
        step = Step()
        try:
            yield step
        except LeaseLostError:
            raise
        except Exception as error:
            step.status = "failed"
            step.detail.setdefault("error", str(error)[:2_000])
            self._report(key, name, started, step, done=True)
            raise
        self._report(key, name, started, step, done=True)

    def upload(self, kind: str, name: str, content: str, content_type: str = "text/plain") -> None:
        """Uploads in full. Content over the size limit is split into parts, never truncated."""
        content = content.replace("\0", "\ufffd")  # PostgreSQL text cannot store NUL
        parts = [content[i : i + ARTIFACT_CHUNK] for i in range(0, len(content), ARTIFACT_CHUNK)]
        if len(parts) <= 1:
            self.client.put_artifact(self.id, kind, name, content, content_type)
            return
        for index, part in enumerate(parts, start=1):
            part_name = f"{name}.part{index}of{len(parts)}"
            self.client.put_artifact(self.id, kind, part_name, part, content_type)

    def upload_output(self, name: str, result: ProcessResult) -> None:
        for stream, content in (("stdout", result.stdout), ("stderr", result.stderr)):
            if content:
                self.upload("log", f"{name}.{stream}.log", content)

    # --- stages ---

    def execute(self, base_commit: str) -> Result:
        # Pre-report every check as not_run, so a run that stops early (or a
        # retry) never shows a missing or stale outcome.
        for key, name in VERIFY_STEPS.items():
            self._report(key, name, now_iso(), Step("skipped", "not_run"), done=False)
        self.upload(
            "context", "context.json", json.dumps(self.context, indent=2), "application/json"
        )

        with self.step("checkout", "Isolated checkout") as step:
            checkout = co.prepare_checkout(
                self.config.target_repo_path,
                self.config.runs_dir,
                self.id,
                self.branch,
                base_commit,
            )
            step.detail["commit"] = base_commit

        with self.step("investigate", f"Investigation ({self.runner.name})") as step:
            self.usage = self.runner.run(checkout, self.context)
            step.detail.update(self.usage.detail)
            for artifact in self.usage.artifacts:
                self.upload(*artifact)
            if self.usage.failure is not None:
                raise RunFailedError(*self.usage.failure)
            handoff = self._read_handoff(checkout)
            step.detail["claimedOutcome"] = handoff.outcome

        if handoff.outcome != "fixed":
            state = "needs_information" if handoff.outcome == "needs_information" else "failed"
            missing = "; ".join(handoff.missing_information)
            summary = handoff.summary + (f" Missing: {missing}" if missing else "")
            return Result(state, summary)

        with self.step("policy", "Changed files stay within the allowed paths") as step:
            patch, files = self._collect_patch(checkout, handoff, step)
        checks = self._verify(checkout, handoff, patch)
        return self._publish(checkout, handoff, patch, files, checks)

    def _read_handoff(self, checkout: co.Checkout) -> Handoff:
        raw = co.read_handoff(checkout)
        if raw is not None:
            self.upload("handoff", "handoff.json", raw, "application/json")
        try:
            return parse_handoff(raw, self.context["ticket"]["id"])
        except HandoffError as error:
            raise RunFailedError("invalid_handoff", str(error)) from error

    def _collect_patch(
        self, checkout: co.Checkout, handoff: Handoff, step: Step
    ) -> tuple[Path, list[str]]:
        files = co.changed_files(checkout)
        step.detail["changedFiles"] = files
        patch = checkout.run_dir / "change.patch"
        co.write_patch(checkout, patch)
        self.upload("diff", "change.patch", patch.read_text("utf8", "replace"), "text/x-diff")
        limits = self.context["limits"]
        violations = co.path_violations(files, limits["editablePaths"], limits["forbiddenPaths"])
        if violations:
            raise RunFailedError("path_policy", "; ".join(violations))
        if handoff.regression_test_file not in files:
            raise RunFailedError(
                "regression_test_missing",
                f"{handoff.regression_test_file} is not among the changed files",
            )
        if files == [handoff.regression_test_file]:
            raise RunFailedError("no_fix", "the change contains a test but no fix")
        return patch, files

    def _verify(self, checkout: co.Checkout, handoff: Handoff, patch: Path) -> dict[str, Check]:
        test_file = handoff.regression_test_file or ""
        test_name = handoff.regression_test_name
        with self.step("install", "Install locked dependencies in a clean clone"):
            repo = co.prepare_verification(self.config.target_repo_path, checkout)
            installed = self.sandbox.install(repo)
            self.upload_output("install", installed)
            if not installed.ok:
                reason = installed.start_error or f"exit code {installed.exit_code}"
                raise RunFailedError("install_failed", f"dependency install failed ({reason})")

        def check(key: str, file: str | None, expect: str | None) -> Check:
            name = key.removeprefix("verify:")
            out_dir = checkout.run_dir / "checks" / name
            out_dir.mkdir(parents=True)
            with self.step(key, VERIFY_STEPS[key]) as step:
                result = self.sandbox.run_check(repo, out_dir, name, file, expect)
                parsed = parse_check(result, expect)
                self._finish_check(step, name, result, parsed, ok=parsed.outcome == "passed")
                if key == "verify:regression-before":
                    step.status = "succeeded" if reproduced(parsed) else "failed"
            return parsed

        # Only the test goes in first, so the bug is still present.
        content = co.read_untrusted(checkout.path, test_file, MAX_TEST_FILE_BYTES)
        destination = repo.joinpath(*test_file.split("/"))
        original = destination.read_bytes() if destination.exists() else None
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(content)
        before = check("verify:regression-before", test_file, test_name)
        if not reproduced(before):
            raise RunFailedError(
                "not_reproduced",
                f"the regression test did not fail without the patch: {before.reason}",
            )
        if original is None:
            destination.unlink()
        else:
            destination.write_bytes(original)
        co.apply_patch(repo, patch)

        results = {
            "regression-after": check("verify:regression-after", test_file, test_name),
            "full-suite": check("verify:full-suite", None, None),
        }
        with self.step("verify:typecheck", VERIFY_STEPS["verify:typecheck"]) as step:
            raw = self.sandbox.typecheck(repo)
            types = parse_typecheck(raw)
            self._finish_check(step, "typecheck", raw, types, ok=types.outcome == "passed")
        results["typecheck"] = types

        problems = [f"{k}: {c.outcome} ({c.reason})" for k, c in results.items() if not _good(c)]
        if problems:
            raise RunFailedError("checks_failed", "; ".join(problems))
        return {"regression-before": before, **results}

    def _publish(
        self,
        checkout: co.Checkout,
        handoff: Handoff,
        patch: Path,
        files: list[str],
        checks: dict[str, Check],
    ) -> Result:
        verified = (
            f"{handoff.summary} The regression test failed before the patch and passed after it; "
            "the full suite and typecheck passed."
        )
        publisher = self.publisher
        blocked = None
        if self.runner.name.startswith("fixture"):
            blocked = "fixture runs never open one"
        elif ":" in self.runner.name:  # an eval variant, such as claude-code-docker:no-skill
            blocked = "eval variants never open one"
        elif self.usage.reviewer_verdict != "approve" or handoff.review_verdict != "approve":
            verdict = self.usage.reviewer_verdict or "not recorded"
            blocked = f"the reviewer's verdict was {verdict}"
        elif publisher is None:
            blocked = "GitHub is not configured"
        if blocked is not None or publisher is None:
            return Result("review_required", f"{verified} No draft PR was opened: {blocked}.")

        request = DraftRequest(
            run_id=self.id,
            ticket_id=self.context["ticket"]["id"],
            ticket_title=self.context["ticket"]["title"],
            branch=self.branch,
            base_commit=checkout.base_commit,
            summary=handoff.summary,
            reproduction_steps=handoff.reproduction_steps,
            changed_files=files,
            checks=[(name, check.outcome, check.reason) for name, check in checks.items()],
            unresolved_concerns=handoff.unresolved_concerns,
            runner=self.runner.name,
        )
        try:
            with self.step("publish", "Open a draft pull request") as step:
                pull = publisher.publish(
                    request, self.config.target_repo_path, checkout.run_dir, patch
                )
                step.detail["url"] = pull.url
        except LeaseLostError:
            raise
        except (PublishError, RuntimeError) as error:
            message = str(error)[:2_000]
            return Result(
                "review_required",
                f"{verified} The draft PR could not be opened: {message}",
                [{"code": "publish_failed", "message": message}],
            )
        return Result("draft_pr_created", f"{verified} Opened a draft PR.", pull_request=pull)

    def _finish_check(
        self, step: Step, name: str, result: ProcessResult, check: Check, *, ok: bool
    ) -> None:
        step.status = "succeeded" if ok else "failed"
        step.outcome = check.outcome
        step.detail["reason"] = check.reason[:2_000]
        self.upload_output(name, result)

    def completion(self, result: Result, base_commit: str) -> dict[str, Any]:
        body: dict[str, Any] = {
            "state": result.state,
            "summary": result.summary[:4_000],
            "runner": self.runner.name,
            "modelIds": self.usage.model_ids,
            "targetRepo": self.config.target_repo_name,
            "targetCommitSha": base_commit,
            "errors": result.errors,
        }
        optional = {
            "inputTokens": self.usage.input_tokens,
            "outputTokens": self.usage.output_tokens,
            "costUsd": self.usage.cost_usd,
            "prUrl": result.pull_request.url if result.pull_request else None,
            "prNumber": result.pull_request.number if result.pull_request else None,
        }
        return {**body, **{key: value for key, value in optional.items() if value is not None}}


def _good(check: Check) -> bool:
    return check.outcome == "passed" and check.expected_test_status in (None, "passed")


def _failure(code: str, message: str) -> Result:
    text = message[:2_000] or code
    return Result("failed", f"Run failed: {text}", [{"code": code, "message": text}])


def process_run(
    claim: dict[str, Any],
    client: PatchDeskClient,
    config: WorkerConfig,
    runner: Runner,
    sandbox: Sandbox,
    publisher: Publisher | None = None,
) -> str | None:
    """Processes one claimed run and returns its final state, or None if the lease was lost."""
    run_id: str = claim["run"]["id"]
    base_commit = co.head_commit(config.target_repo_path)
    lease = config.lease_seconds
    with Heartbeat(lambda: client.heartbeat(run_id, lease), lease / 3) as heartbeat:
        run = _Run(claim, client, config, runner, sandbox, lambda: heartbeat.lost, publisher)
        try:
            try:
                result = run.execute(base_commit)
            except LeaseLostError:
                raise
            except RunFailedError as error:
                result = _failure(error.code, str(error))
            except Exception as error:
                log.exception("run %s: unexpected error", run_id)
                result = _failure("worker_error", f"{type(error).__name__}: {error}")
            try:
                client.complete(run_id, run.completion(result, base_commit))
            except LeaseLostError as error:
                if result.state not in ("review_required", "draft_pr_created"):
                    raise
                # 409 also means the server refused the success claim. If the lease is
                # really gone, this second attempt is refused too.
                result = _failure("success_refused", str(error))
                client.complete(run_id, run.completion(result, base_commit))
        except LeaseLostError as error:
            log.warning("run %s: lease lost, abandoning it: %s", run_id, error)
            return None
    try:
        co.remove_tree(co.run_directory(config.runs_dir, run_id))
    except OSError as error:
        log.warning("run %s: could not remove its directory: %s", run_id, error)
    return result.state
