from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

from patchdesk_worker import process, sandbox
from patchdesk_worker.config import ConfigError

from .conftest import make_result


@pytest.fixture
def commands(monkeypatch: pytest.MonkeyPatch) -> list[tuple[list[str], dict[str, str]]]:
    """MOCK of process.run: records Docker commands instead of running them."""
    calls: list[tuple[list[str], dict[str, str]]] = []

    def record(
        args: list[str], *, timeout_seconds: float, env: dict[str, str] | None = None
    ) -> process.ProcessResult:
        calls.append((args, env or {}))
        return make_result(None, timed_out=True) if args[1] == "run" else make_result()

    monkeypatch.setattr(process, "run", record)
    return calls


def test_checks_are_offline_limited_and_read_only(
    commands: list[tuple[list[str], dict[str, str]]], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PATCHDESK_GITHUB_TOKEN", "github-secret")
    monkeypatch.setenv("PATCHDESK_WORKER_TOKEN", "worker-secret")
    box = sandbox.DockerSandbox("image")
    repo, out = Path("repo"), Path("out")
    user = sandbox.container_user()
    box.run_check(repo, out, "full-suite", None, None)
    box.typecheck(repo)
    runs = [(args, env) for args, env in commands if args[1] == "run"]
    assert len(runs) == 2
    for args, env in runs:
        joined = " ".join(args)
        for flag in ("--network none", "--cap-drop ALL", "no-new-privileges", f"--user {user}"):
            assert flag in joined
        for flag in ("--cpus", "--memory", "--pids-limit", "--rm"):
            assert flag in args
        assert f"{repo}:/work:ro" in args
        assert "-e" not in args
        assert "secret" not in joined + " ".join(env.values())


@pytest.mark.skipif(sys.platform == "win32", reason="Docker Desktop maps file ownership itself")
def test_linux_containers_run_as_the_worker_and_never_as_root(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(os, "getuid", lambda: 1001, raising=False)
    monkeypatch.setattr(os, "getgid", lambda: 1002, raising=False)
    assert sandbox.container_user() == "1001:1002"
    monkeypatch.setattr(os, "getuid", lambda: 0, raising=False)
    with pytest.raises(ConfigError, match="root"):
        sandbox.container_user()


def test_install_receives_no_secrets(
    commands: list[tuple[list[str], dict[str, str]]], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "model-secret")
    sandbox.DockerSandbox("image").install(Path("repo"))
    args, env = commands[0]
    passed = {args[i + 1] for i, arg in enumerate(args) if arg == "-e"}
    assert passed == {"COREPACK_ENABLE_DOWNLOAD_PROMPT", "COREPACK_HOME"}
    assert "model-secret" not in env.values()


LOCKED = " ERR_PNPM_EACCES  EACCES: permission denied, rename '/work/a_tmp_8_1' -> '/work/a'"


@pytest.mark.parametrize(
    ("outputs", "attempts", "exit_code"),
    [
        ([(1, LOCKED), (0, "Done")], 2, 0),
        ([(1, LOCKED), (1, LOCKED), (0, "Done")], 2, 1),
        ([(1, "ERR_PNPM_OUTDATED_LOCKFILE"), (0, "Done")], 1, 1),
        ([(0, "Done")], 1, 0),
    ],
)
def test_install_is_retried_once_and_only_for_a_locked_file(
    monkeypatch: pytest.MonkeyPatch,
    outputs: list[tuple[int, str]],
    attempts: int,
    exit_code: int,
) -> None:
    calls = 0

    def run(spec: sandbox.ContainerSpec) -> process.ProcessResult:
        nonlocal calls
        calls += 1
        return make_result(*outputs[calls - 1])

    monkeypatch.setattr(sandbox, "run_container", run)
    result = sandbox.DockerSandbox("image").install(Path("repo"))
    assert (calls, result.exit_code) == (attempts, exit_code)
    if attempts == 2:  # the first failure stays in the log
        assert LOCKED in result.stdout and "installing once more" in result.stdout


def test_timed_out_container_is_killed(commands: list[tuple[list[str], dict[str, str]]]) -> None:
    sandbox.DockerSandbox("image").typecheck(Path("repo"))
    run, kill = commands[0][0], commands[1][0]
    assert kill == ["docker", "kill", run[run.index("--name") + 1]]


def test_process_timeout_and_missing_command_are_reported() -> None:
    slow = process.run([sys.executable, "-c", "import time; time.sleep(30)"], timeout_seconds=0.5)
    assert slow.timed_out and slow.exit_code is None and not slow.ok
    missing = process.run(["patchdesk-no-such-command"], timeout_seconds=5)
    assert missing.start_error is not None and not missing.ok
