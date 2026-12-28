"""Isolated per-run checkouts of the target repository.

A checkout isolates files only; it is NOT a security boundary. Target code runs
in restricted containers (see sandbox.py).
"""

from __future__ import annotations

import shutil
import stat
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import REPO_ROOT
from .process import git

#: Paths the agent tooling writes into the checkout. Never part of the diff.
EXCLUDED_PATHS = (".patchdesk/", ".claude/")


@dataclass(frozen=True)
class Checkout:
    path: Path
    base_commit: str
    branch: str


def _force_remove(function: Callable[..., Any], path: str, _: object) -> None:
    Path(path).chmod(stat.S_IWRITE)
    function(path)


def remove_tree(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path, onexc=_force_remove)


def prepare_checkout(target_repo: Path, runs_dir: Path, run_id: str, branch: str) -> Checkout:
    """Clones the target into runs_dir/<run_id>/repo on a fresh branch.

    A retry of the same run starts from a clean clone, so a half-finished
    earlier attempt cannot leak into the new one.
    """
    run_dir = runs_dir / run_id
    remove_tree(run_dir)
    run_dir.mkdir(parents=True)
    repo = run_dir / "repo"
    git(
        ["clone", "--quiet", "--no-hardlinks", str(target_repo), str(repo)],
        cwd=run_dir,
        timeout_seconds=300,
    )
    base_commit = git(["rev-parse", "HEAD"], cwd=repo).strip()
    git(["checkout", "--quiet", "-b", branch], cwd=repo)
    exclude = repo / ".git" / "info" / "exclude"
    exclude.parent.mkdir(parents=True, exist_ok=True)
    with exclude.open("a", encoding="utf8") as handle:
        handle.write("\n# PatchDesk run tooling\n" + "\n".join(EXCLUDED_PATHS) + "\n")
    (repo / ".patchdesk").mkdir()
    return Checkout(path=repo, base_commit=base_commit, branch=branch)


def install_agent_tooling(checkout: Checkout) -> None:
    """Copies the resolve-ticket skill and the subagents into the checkout's .claude/."""
    source = REPO_ROOT / ".claude"
    destination = checkout.path / ".claude"
    shutil.copytree(source / "skills" / "resolve-ticket", destination / "skills" / "resolve-ticket")
    shutil.copytree(source / "agents", destination / "agents")


def changed_files(checkout: Checkout) -> list[str]:
    """Files changed relative to the base commit (tracked and new), excluding run tooling."""
    git(["add", "--intent-to-add", "--all"], cwd=checkout.path)
    output = git(["diff", "--name-only", checkout.base_commit], cwd=checkout.path)
    return sorted(
        line for line in output.splitlines() if line and not line.startswith(EXCLUDED_PATHS)
    )


def diff(checkout: Checkout) -> str:
    git(["add", "--intent-to-add", "--all"], cwd=checkout.path)
    return git(
        ["diff", checkout.base_commit, "--", ".", *[f":(exclude){p}" for p in EXCLUDED_PATHS]],
        cwd=checkout.path,
    )
