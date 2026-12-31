"""Restricted, disposable containers for running target-repository code.

Every container gets CPU, memory, and process limits, drops all Linux
capabilities, and cannot gain privileges. Test containers have no network.
Only the dependency-install step and the agent (which must reach the model
API) have network access. Secrets are passed only where named, never by
inheriting the worker's environment.
"""

from __future__ import annotations

import os
import re
import sys
import uuid
from dataclasses import dataclass, field, replace
from pathlib import Path

from . import process
from .config import REPO_ROOT, ConfigError

SCRIPTS_DIR = REPO_ROOT / ".claude" / "skills" / "resolve-ticket" / "scripts"
#: On Windows, another program (such as a virus scanner) can briefly lock a new file
#: in the mounted checkout, and pnpm then cannot rename it.
_LOCKED_FILE = re.compile(r"\b(EACCES|EPERM|EBUSY)\b.*\brename\b")


@dataclass(frozen=True)
class Limits:
    cpus: str = "2"
    memory: str = "2g"
    pids: int = 512
    timeout_seconds: int = 600


@dataclass(frozen=True)
class ContainerSpec:
    image: str
    workdir_mount: Path
    command: list[str]
    network: bool
    limits: Limits = field(default_factory=Limits)
    #: Explicit environment for the container. Nothing else is passed through.
    env: dict[str, str] = field(default_factory=dict)
    workdir_read_only: bool = False
    read_only_mounts: dict[Path, str] = field(default_factory=dict)
    writable_mounts: dict[Path, str] = field(default_factory=dict)
    name_prefix: str = "patchdesk"
    #: Joins this Docker network instead of the default one. Ignored without `network`.
    network_name: str | None = None


def container_user() -> str:
    """The user containers run as.

    On Linux a mounted checkout keeps its owner, so containers must run as the
    worker's own user to write to it. Docker Desktop maps ownership itself.
    """
    if sys.platform == "win32":
        return "node"
    if os.getuid() == 0:
        raise ConfigError("do not run the worker as root: target code would run as root too")
    return f"{os.getuid()}:{os.getgid()}"


def docker_args(spec: ContainerSpec, name: str) -> list[str]:
    args = [
        "docker",
        "run",
        "--rm",
        "--name",
        name,
        "--cpus",
        spec.limits.cpus,
        "--memory",
        spec.limits.memory,
        "--pids-limit",
        str(spec.limits.pids),
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--user",
        container_user(),
        # That user may have no home directory in the image. /tmp is always writable.
        "--env=HOME=/tmp",
        "-v",
        f"{spec.workdir_mount}:/work{':ro' if spec.workdir_read_only else ''}",
        "-w",
        "/work",
    ]
    if not spec.network:
        args += ["--network", "none"]
    elif spec.network_name:
        args += ["--network", spec.network_name]
    for host_path, container_path in spec.read_only_mounts.items():
        args += ["-v", f"{host_path}:{container_path}:ro"]
    for host_path, container_path in spec.writable_mounts.items():
        args += ["-v", f"{host_path}:{container_path}"]
    for key in sorted(spec.env):
        # Value is read from this process's environment by docker, not placed in argv.
        args += ["-e", key]
    return [*args, spec.image, *spec.command]


def run_container(spec: ContainerSpec) -> process.ProcessResult:
    """Runs a container to completion. On timeout the container is killed, not left running."""
    name = f"{spec.name_prefix}-{uuid.uuid4().hex[:12]}"
    env = dict(spec.env)
    result = process.run(
        docker_args(spec, name),
        timeout_seconds=spec.limits.timeout_seconds,
        env=docker_environment(env),
    )
    if result.timed_out:
        process.run(["docker", "kill", name], timeout_seconds=30)
    return result


def docker_environment(env: dict[str, str]) -> dict[str, str]:
    """The docker CLI itself needs a few host variables (Windows profile paths, docker config)."""
    keep = (
        "PATH",
        "SYSTEMROOT",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "HOME",
        "DOCKER_HOST",
        "DOCKER_CONFIG",
        "TEMP",
        "TMP",
    )
    base = {key: os.environ[key] for key in keep if key in os.environ}
    return {**base, **env}


@dataclass(frozen=True)
class DockerSandbox:
    """Runs the verification commands. Every check gets a read-only checkout and no network."""

    image: str
    timeout_seconds: int = 600

    def install(self, repo: Path) -> process.ProcessResult:
        """Installs the target's locked dependencies inside Linux (native binaries must match)."""
        # The package store stays in the container, so it is discarded with it.
        install = (
            "corepack pnpm install --frozen-lockfile --config.confirmModulesPurge=false"
            " --store-dir /tmp/pnpm-store"
        )
        spec = ContainerSpec(
            image=self.image,
            workdir_mount=repo,
            command=["sh", "-c", install],
            network=True,
            limits=Limits(timeout_seconds=self.timeout_seconds),
            env={"COREPACK_ENABLE_DOWNLOAD_PROMPT": "0", "COREPACK_HOME": "/tmp/corepack"},  # noqa: S108
            name_prefix="patchdesk-install",
        )
        first = run_container(spec)
        if first.ok or not _LOCKED_FILE.search(first.stdout + first.stderr):
            return first
        # The lockfile fixes the result, so a second try cannot hide a real problem.
        second = run_container(spec)
        note = "\n[patchdesk] a file was locked; installing once more\n"
        return replace(second, stdout=first.stdout + first.stderr + note + second.stdout)

    def run_check(
        self,
        repo: Path,
        out_dir: Path,
        name: str,
        test_file: str | None,
        expect_test: str | None,
    ) -> process.ProcessResult:
        """Runs one test command through run-check.ts, which prints its result as JSON.

        The checkout is read-only, so test code cannot alter later checks by
        editing sources or the test runner. Only `out_dir` is writable, and
        each check gets its own.
        """
        report = "/out/report.json"
        command = [
            "node",
            "/patchdesk/scripts/run-check.ts",
            "--name",
            name,
            "--report",
            report,
            "--timeout-ms",
            str(max(self.timeout_seconds - 30, 10) * 1000),
            *(["--expect-test", expect_test] if expect_test else []),
            "--",
            "node",
            "node_modules/vitest/vitest.mjs",
            "run",
            "--reporter=json",
            f"--outputFile={report}",
            *([test_file] if test_file else []),
        ]
        return self._offline(
            repo, command, "patchdesk-check", {out_dir: "/out"}, {SCRIPTS_DIR: "/patchdesk/scripts"}
        )

    def typecheck(self, repo: Path) -> process.ProcessResult:
        tsc = ["node", "node_modules/typescript/bin/tsc", "-p", "tsconfig.json", "--noEmit"]
        return self._offline(repo, tsc, "patchdesk-typecheck", {}, {})

    def _offline(
        self,
        repo: Path,
        command: list[str],
        name_prefix: str,
        writable: dict[Path, str],
        read_only: dict[Path, str],
    ) -> process.ProcessResult:
        return run_container(
            ContainerSpec(
                image=self.image,
                workdir_mount=repo,
                workdir_read_only=True,
                command=command,
                network=False,
                limits=Limits(timeout_seconds=self.timeout_seconds),
                writable_mounts=writable,
                read_only_mounts=read_only,
                name_prefix=name_prefix,
            )
        )
