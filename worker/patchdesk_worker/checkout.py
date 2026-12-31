"""Isolated per-run checkouts of the target repository.

A checkout isolates files only; it is NOT a security boundary. Target code runs
in restricted containers (see sandbox.py).

Each run directory holds:
  repo/         the runner's checkout. Untrusted once an agent has touched it.
  trusted.git/  a copy of repo/.git taken before the agent ran. The worker reads
                changes through it, because Git settings inside repo/.git could
                make a Git command on the host execute something.
  verify/       a clean clone where the patch is checked.
  publish/      a clean clone where the verified patch is committed for a draft PR.
"""

from __future__ import annotations

import os
import shutil
import stat
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from .process import git

#: Paths the agent tooling writes into the checkout. Never part of the diff.
EXCLUDED_PATHS = (".patchdesk/", ".claude/")
MAX_HANDOFF_BYTES = 1_000_000
#: Windows' tag for a symlink created inside a Linux container (pnpm makes these).
_LINUX_SYMLINK = 0xA000001D


class UnsafeCheckoutError(Exception):
    """The checkout contains something the worker must not follow or read."""


@dataclass(frozen=True)
class Checkout:
    path: Path
    trusted_git_dir: Path
    run_dir: Path
    base_commit: str
    branch: str


def _force_remove(function: Callable[..., Any], path: str, _: object) -> None:
    info = os.lstat(path)
    if getattr(info, "st_reparse_tag", 0) == _LINUX_SYMLINK:
        # Windows cannot follow these. This removes the link itself, never its target.
        (os.rmdir if stat.S_ISDIR(info.st_mode) else os.unlink)(path)
        return
    Path(path).chmod(stat.S_IWRITE)
    function(path)


def _long_path(path: Path) -> Path:
    """Windows hides files whose path exceeds 260 characters unless it has this prefix.

    Containers create such files under node_modules, and deleting a tree without
    the prefix fails with "directory is not empty".
    """
    if os.name != "nt":
        return path
    text = str(path.absolute())
    return path if text.startswith("\\\\") else Path("\\\\?\\" + text)


def remove_tree(path: Path) -> None:
    target = _long_path(path)
    if target.exists():
        shutil.rmtree(target, onexc=_force_remove)


def run_directory(runs_dir: Path, run_id: str) -> Path:
    """The run's directory. The ID must be a UUID, because this path gets deleted."""
    return runs_dir / str(uuid.UUID(run_id))


def head_commit(repo: Path) -> str:
    return git(["rev-parse", "HEAD"], cwd=repo).strip()


def _clone(target_repo: Path, destination: Path) -> None:
    git(
        ["clone", "--quiet", "--no-hardlinks", str(target_repo), str(destination)],
        cwd=destination.parent,
        timeout_seconds=300,
    )


def prepare_checkout(
    target_repo: Path, runs_dir: Path, run_id: str, branch: str, base_commit: str
) -> Checkout:
    """Clones the target into runs_dir/<run_id>/repo on a fresh branch.

    A retry of the same run starts from a clean clone, so a half-finished
    earlier attempt cannot leak into the new one.
    """
    run_dir = run_directory(runs_dir, run_id)
    remove_tree(run_dir)
    run_dir.mkdir(parents=True)
    repo = run_dir / "repo"
    _clone(target_repo, repo)
    git(["checkout", "--quiet", "-b", branch, base_commit], cwd=repo)
    exclude = repo / ".git" / "info" / "exclude"
    exclude.parent.mkdir(parents=True, exist_ok=True)
    with exclude.open("a", encoding="utf8") as handle:
        handle.write("\n# PatchDesk run tooling\n" + "\n".join(EXCLUDED_PATHS) + "\n")
    (repo / ".patchdesk").mkdir()
    trusted = run_dir / "trusted.git"
    shutil.copytree(repo / ".git", trusted)
    return Checkout(repo, trusted, run_dir, base_commit, branch)


def prepare_verification(target_repo: Path, checkout: Checkout) -> Path:
    """A clean clone at the base commit, untouched by the agent."""
    return clone_at(target_repo, checkout.run_dir / "verify", checkout.base_commit)


def clone_at(target_repo: Path, path: Path, commit: str) -> Path:
    _clone(target_repo, path)
    git(["checkout", "--quiet", "--detach", commit], cwd=path)
    return path


def _assert_no_nested_git(repo: Path) -> None:
    for directory, names, files in os.walk(repo):
        at_root = Path(directory) == repo
        if ".git" in [*names, *files] and not at_root:
            raise UnsafeCheckoutError(f"nested Git repository in {Path(directory).name}")
        names[:] = [name for name in names if name not in ("node_modules", ".git")]


def _trusted_git(checkout: Checkout, args: list[str]) -> str:
    base = ["--git-dir", str(checkout.trusted_git_dir), "--work-tree", str(checkout.path)]
    return git([*base, *args], cwd=checkout.path)


_DIFF = ["diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all"]


def changed_files(checkout: Checkout) -> list[str]:
    """Files changed relative to the base commit (tracked and new), excluding run tooling."""
    _assert_no_nested_git(checkout.path)
    _trusted_git(checkout, ["add", "--intent-to-add", "--all"])
    output = _trusted_git(checkout, [*_DIFF, "--name-only", "-z", checkout.base_commit])
    return sorted(
        name for name in output.split("\0") if name and not name.startswith(EXCLUDED_PATHS)
    )


def write_patch(checkout: Checkout, destination: Path) -> None:
    """Writes the full change as a patch file. Call changed_files() first: it adds new files."""
    excludes = [f":(exclude){path}" for path in EXCLUDED_PATHS]
    output = f"--output={destination}"
    _trusted_git(checkout, [*_DIFF, "--binary", output, checkout.base_commit, "--", ".", *excludes])


def apply_patch(repo: Path, patch: Path) -> None:
    git(["apply", "--whitespace=nowarn", str(patch)], cwd=repo)


def _matches(name: str, rule: str) -> bool:
    return name.startswith(rule) if rule.endswith("/") else name == rule


def path_violations(files: list[str], editable: list[str], forbidden: list[str]) -> list[str]:
    """Reasons the changed files break the run's path limits. Empty when they do not."""
    violations = []
    for name in files:
        if any(_matches(name, rule) for rule in forbidden):
            violations.append(f"{name} is a forbidden path")
        elif not any(_matches(name, rule) for rule in editable):
            violations.append(f"{name} is outside the editable paths")
    return violations


def read_untrusted(root: Path, relative: str, max_bytes: int) -> bytes:
    """Reads a file an agent may have written, refusing anything that leaves the checkout."""
    parts = PurePosixPath(relative)
    if parts.is_absolute() or ".." in parts.parts or "\\" in relative or ":" in relative:
        raise UnsafeCheckoutError(f"unsafe path: {relative}")
    path = root.joinpath(*parts.parts)
    if path.resolve() != root.resolve().joinpath(*parts.parts) or not path.is_file():
        raise UnsafeCheckoutError(f"not a regular file in the checkout: {relative}")
    if path.stat().st_size > max_bytes:
        raise UnsafeCheckoutError(f"{relative} is larger than {max_bytes} bytes")
    return path.read_bytes()


def read_handoff(checkout: Checkout) -> str | None:
    if not os.path.lexists(checkout.path / ".patchdesk" / "handoff.json"):
        return None
    raw = read_untrusted(checkout.path, ".patchdesk/handoff.json", MAX_HANDOFF_BYTES)
    return raw.decode("utf8", "replace")
