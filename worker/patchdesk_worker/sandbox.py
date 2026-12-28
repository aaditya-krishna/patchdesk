"""Restricted, disposable containers for running target-repository code.

Every container gets CPU, memory, and process limits, drops all Linux
capabilities, and cannot gain privileges. Test containers have no network.
Only the dependency-install step and the agent (which must reach the model
API) have network access. Secrets are passed only where named, never by
inheriting the worker's environment.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from pathlib import Path

from . import process
from .config import REPO_ROOT

SCRIPTS_DIR = REPO_ROOT / ".claude" / "skills" / "resolve-ticket" / "scripts"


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
    read_only_mounts: dict[Path, str] = field(default_factory=dict)
    name_prefix: str = "patchdesk"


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
        "node",
        "-v",
        f"{spec.workdir_mount}:/work",
        "-w",
        "/work",
    ]
    if not spec.network:
        args += ["--network", "none"]
    for host_path, container_path in spec.read_only_mounts.items():
        args += ["-v", f"{host_path}:{container_path}:ro"]
    for key in sorted(spec.env):
        # Value is read from this process's environment by docker, not placed in argv.
        args += ["-e", key]
    return [*args, spec.image, *spec.command]


def run_container(spec: ContainerSpec) -> process.ProcessResult:
    """Runs a container to completion. On timeout the container is killed, not left running."""
    name = f"{spec.name_prefix}-{uuid.uuid4().hex[:12]}"
    env = {"PATH": _path_env(), **spec.env}
    result = process.run(
        docker_args(spec, name),
        timeout_seconds=spec.limits.timeout_seconds,
        env=_with_system_env(env),
    )
    if result.timed_out:
        process.run(["docker", "kill", name], timeout_seconds=30)
    return result


def _path_env() -> str:
    import os

    return os.environ.get("PATH", "")


def _with_system_env(env: dict[str, str]) -> dict[str, str]:
    """The docker CLI itself needs a few host variables (Windows profile paths, docker config)."""
    import os

    keep = (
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


def install_dependencies(
    checkout: Path, image: str, timeout_seconds: int = 600
) -> process.ProcessResult:
    """Installs the target's locked dependencies inside Linux (native binaries must match)."""
    return run_container(
        ContainerSpec(
            image=image,
            workdir_mount=checkout,
            command=[
                "sh",
                "-c",
                "corepack pnpm install --frozen-lockfile --config.confirmModulesPurge=false",
            ],
            network=True,
            limits=Limits(timeout_seconds=timeout_seconds, memory="2g"),
            env={
                "COREPACK_ENABLE_DOWNLOAD_PROMPT": "0",
                "COREPACK_HOME": "/work/.patchdesk/corepack",
            },
            name_prefix="patchdesk-install",
        )
    )


def run_check(
    checkout: Path,
    image: str,
    name: str,
    test_file: str | None,
    expect_test: str | None,
    timeout_seconds: int = 300,
) -> process.ProcessResult:
    """Runs one test command offline through run-check.ts; the result JSON lands in .patchdesk/."""
    report = f".patchdesk/{name}.report.json"
    command = [
        "node",
        "/patchdesk/scripts/run-check.ts",
        "--name",
        name,
        "--report",
        report,
        "--out",
        f".patchdesk/{name}.json",
        "--timeout-ms",
        str((timeout_seconds - 30) * 1000),
        *(["--expect-test", expect_test] if expect_test else []),
        "--",
        "node",
        "node_modules/vitest/vitest.mjs",
        "run",
        "--reporter=json",
        f"--outputFile={report}",
        *([test_file] if test_file else []),
    ]
    return run_container(
        ContainerSpec(
            image=image,
            workdir_mount=checkout,
            command=command,
            network=False,
            limits=Limits(timeout_seconds=timeout_seconds),
            read_only_mounts={SCRIPTS_DIR: "/patchdesk/scripts"},
            name_prefix="patchdesk-check",
        )
    )
