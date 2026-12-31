"""Worker configuration, read only from environment variables (never from code or files in git)."""

from __future__ import annotations

import os
import socket
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


#: "full" is the product. The others exist only to measure what the skill and the reviewer add.
AGENT_VARIANTS = ("full", "no-skill", "no-reviewer")


class ConfigError(Exception):
    """A required setting is missing or invalid."""


def _load_dotenv(path: Path) -> dict[str, str]:
    """Minimal .env reader (KEY=VALUE lines). Values in os.environ take precedence."""
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for raw in path.read_text(encoding="utf8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip()
    return values


def _env() -> dict[str, str]:
    merged = _load_dotenv(REPO_ROOT / ".env")
    merged.update(os.environ)
    return merged


@dataclass(frozen=True)
class WorkerConfig:
    api_url: str
    worker_token: str
    worker_id: str
    target_repo_path: Path
    target_repo_name: str
    runs_dir: Path
    lease_seconds: int
    runner: str
    sandbox_image: str
    agent_image: str
    agent_model: str
    agent_variant: str
    #: Given only to the gateway container, never to the agent container.
    anthropic_api_key: str | None
    mcp_token: str | None
    github_token: str | None
    github_repo: str | None
    fixture_bug: str | None
    command_timeout_seconds: int

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> WorkerConfig:
        values = _env() if env is None else env

        def required(key: str) -> str:
            value = values.get(key, "").strip()
            if not value:
                raise ConfigError(f"{key} is not set")
            return value

        token = required("PATCHDESK_WORKER_TOKEN")
        if len(token) < 32:
            raise ConfigError("PATCHDESK_WORKER_TOKEN must be at least 32 characters")
        target = Path(required("PATCHDESK_TARGET_REPO_PATH")).expanduser().resolve()
        runner = values.get("PATCHDESK_RUNNER", "claude").strip()
        if runner not in {"claude", "fixture"}:
            raise ConfigError("PATCHDESK_RUNNER must be 'claude' or 'fixture'")
        variant = values.get("PATCHDESK_AGENT_VARIANT", "").strip() or "full"
        if variant not in AGENT_VARIANTS:
            raise ConfigError(f"PATCHDESK_AGENT_VARIANT must be one of {', '.join(AGENT_VARIANTS)}")
        return WorkerConfig(
            api_url=values.get("PATCHDESK_API_URL", "http://localhost:3000").rstrip("/"),
            worker_token=token,
            worker_id=values.get("PATCHDESK_WORKER_ID", f"worker-{socket.gethostname()}")[:100],
            target_repo_path=target,
            target_repo_name=values.get("PATCHDESK_TARGET_REPO", target.name),
            runs_dir=Path(values.get("PATCHDESK_RUNS_DIR", str(REPO_ROOT / "worker" / ".runs"))),
            lease_seconds=int(values.get("PATCHDESK_LEASE_SECONDS", "120")),
            runner=runner,
            sandbox_image=values.get("PATCHDESK_SANDBOX_IMAGE", "node:24-bookworm-slim"),
            agent_image=values.get("PATCHDESK_AGENT_IMAGE", "patchdesk-agent:local"),
            agent_model=values.get("PATCHDESK_AGENT_MODEL", "claude-opus-5-5"),
            agent_variant=variant,
            anthropic_api_key=values.get("ANTHROPIC_API_KEY", "").strip() or None,
            mcp_token=values.get("PATCHDESK_MCP_TOKEN", "").strip() or None,
            github_token=values.get("PATCHDESK_GITHUB_TOKEN") or None,
            github_repo=values.get("PATCHDESK_GITHUB_REPO") or None,
            fixture_bug=values.get("PATCHDESK_FIXTURE_BUG") or None,
            command_timeout_seconds=int(values.get("PATCHDESK_COMMAND_TIMEOUT_SECONDS", "600")),
        )
