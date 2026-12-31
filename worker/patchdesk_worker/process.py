"""Subprocess execution with a timeout and captured output, for every command the worker runs."""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class ProcessResult:
    args: list[str]
    #: None when the process timed out or could not start.
    exit_code: int | None
    stdout: str
    stderr: str
    timed_out: bool
    start_error: str | None = None

    @property
    def ok(self) -> bool:
        return self.exit_code == 0 and not self.timed_out and self.start_error is None


def run(
    args: list[str],
    *,
    timeout_seconds: float,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    stdin: str | None = None,
) -> ProcessResult:
    """Runs a command without a shell. Never raises for non-zero exits or timeouts."""
    try:
        completed = subprocess.run(
            args,
            cwd=cwd,
            env=env,
            input=stdin,
            capture_output=True,
            text=True,
            encoding="utf8",
            errors="replace",
            timeout=timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        stdout = (
            error.stdout
            if isinstance(error.stdout, str)
            else (error.stdout or b"").decode("utf8", "replace")
        )
        stderr = (
            error.stderr
            if isinstance(error.stderr, str)
            else (error.stderr or b"").decode("utf8", "replace")
        )
        return ProcessResult(args, None, stdout, stderr, timed_out=True)
    except OSError as error:
        return ProcessResult(args, None, "", "", timed_out=False, start_error=str(error))
    return ProcessResult(args, completed.returncode, completed.stdout, completed.stderr, False)


def git(args: list[str], cwd: Path, timeout_seconds: float = 120) -> str:
    """Runs git and returns stdout; raises RuntimeError with stderr on failure."""
    result = run(["git", *args], cwd=cwd, timeout_seconds=timeout_seconds)
    if not result.ok:
        raise RuntimeError(
            f"git {' '.join(args)} failed: {result.stderr.strip() or result.start_error}"
        )
    return result.stdout
