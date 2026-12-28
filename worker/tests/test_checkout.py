from __future__ import annotations

from pathlib import Path

import pytest

from patchdesk_worker import checkout as co
from patchdesk_worker.process import git

from .conftest import RUN_ID


@pytest.fixture
def checkout(tmp_path: Path, target: Path) -> co.Checkout:
    return co.prepare_checkout(
        target, tmp_path / "runs", RUN_ID, "patchdesk/x", co.head_commit(target)
    )


def test_checkout_is_isolated_from_the_target(checkout: co.Checkout, target: Path) -> None:
    (checkout.path / "src" / "app.ts").write_text("changed")
    assert "bug" in (target / "src" / "app.ts").read_text()
    assert git(["status", "--porcelain"], cwd=target) == ""
    assert git(["branch", "--list", "patchdesk/*"], cwd=target) == ""


def test_retry_starts_clean(checkout: co.Checkout, target: Path) -> None:
    (checkout.path / "src" / "leftover.ts").write_text("x")
    again = co.prepare_checkout(
        target, checkout.run_dir.parent, RUN_ID, "patchdesk/x", checkout.base_commit
    )
    assert co.changed_files(again) == []


def test_removes_files_beyond_the_windows_path_limit(tmp_path: Path) -> None:
    folder = tmp_path / "run"
    deep = co._long_path(folder)
    for _ in range(6):
        deep = deep / ("d" * 60)
    deep.mkdir(parents=True)
    (deep / "file.txt").write_text("x")
    co.remove_tree(folder)
    assert not folder.exists()


def test_run_id_must_be_a_uuid(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        co.run_directory(tmp_path, "../../elsewhere")


def test_changes_include_new_deleted_and_renamed_files_but_not_tooling(
    checkout: co.Checkout, target: Path
) -> None:
    (checkout.path / "tests").mkdir(exist_ok=True)
    (checkout.path / "tests" / "new.test.ts").write_text("new\n", newline="\n")
    (checkout.path / ".patchdesk" / "handoff.json").write_text("{}")
    (checkout.path / "package.json").rename(checkout.path / "src" / "moved.json")
    assert co.changed_files(checkout) == ["package.json", "src/moved.json", "tests/new.test.ts"]

    patch = checkout.run_dir / "change.patch"
    co.write_patch(checkout, patch)
    clean = co.prepare_verification(target, checkout)
    co.apply_patch(clean, patch)
    assert (clean / "tests" / "new.test.ts").read_text() == "new\n"
    assert not (clean / "package.json").exists()
    assert not (clean / ".patchdesk").exists()


def test_git_settings_written_by_the_agent_are_not_used(checkout: co.Checkout) -> None:
    """An agent could set a Git command hook in its own .git/config to run code on the host."""
    marker = checkout.run_dir / "executed"
    command = f"touch '{marker.as_posix()}'; true"
    git(["config", "core.fsmonitor", command], cwd=checkout.path)
    (checkout.path / "src" / "app.ts").write_text("changed\n", newline="\n")
    git(["status"], cwd=checkout.path)
    assert marker.exists(), (
        "the attack must work through the untrusted .git, or this proves nothing"
    )
    marker.unlink()

    assert co.changed_files(checkout) == ["src/app.ts"]
    co.write_patch(checkout, checkout.run_dir / "change.patch")
    assert not marker.exists()


def test_nested_repository_is_refused(checkout: co.Checkout) -> None:
    git(["init", "--quiet", "src/nested"], cwd=checkout.path)
    with pytest.raises(co.UnsafeCheckoutError):
        co.changed_files(checkout)


def test_path_policy() -> None:
    editable, forbidden = ["src/", "tests/"], ["package.json", "src/secret/"]
    assert co.path_violations(["src/a.ts", "tests/b.ts"], editable, forbidden) == []
    files = ["package.json", "src/secret/k.ts", "vitest.config.ts", "srcx/a.ts"]
    assert len(co.path_violations(files, editable, forbidden)) == 4


@pytest.mark.parametrize("path", ["../target/package.json", "/etc/passwd", "C:/x", "a\\b", "src"])
def test_unsafe_reads_are_refused(checkout: co.Checkout, path: str) -> None:
    with pytest.raises(co.UnsafeCheckoutError):
        co.read_untrusted(checkout.path, path, 100)


def test_symlinks_and_large_files_are_refused(checkout: co.Checkout, target: Path) -> None:
    with pytest.raises(co.UnsafeCheckoutError):
        co.read_untrusted(checkout.path, "src/app.ts", 3)
    link = checkout.path / "src" / "link.ts"
    try:
        link.symlink_to(target / "package.json")
    except OSError:
        pytest.skip("creating symlinks needs extra privileges on this machine")
    with pytest.raises(co.UnsafeCheckoutError):
        co.read_untrusted(checkout.path, "src/link.ts", 100)
