"""Worker entry point: python -m patchdesk_worker [--once]"""

from __future__ import annotations

import argparse
import logging
import sys
import time

from .checkout import head_commit
from .claude_runner import ClaudeRunner
from .config import ConfigError, WorkerConfig
from .github import GitHubPublisher, PublishError
from .jobs import ApiError, PatchDeskClient
from .pipeline import process_run
from .runner import FixtureRunner, Runner
from .sandbox import DockerSandbox, container_user

POLL_SECONDS = 3
log = logging.getLogger("patchdesk_worker")


def create_runner(config: WorkerConfig, sandbox: DockerSandbox) -> Runner:
    """Never falls back from one runner to the other."""
    if config.runner == "fixture":
        if config.fixture_bug is None:
            raise ConfigError("PATCHDESK_RUNNER=fixture needs PATCHDESK_FIXTURE_BUG")
        return FixtureRunner(config.fixture_bug)
    if config.anthropic_api_key is None or config.mcp_token is None:
        raise ConfigError(
            "PATCHDESK_RUNNER=claude needs ANTHROPIC_API_KEY and PATCHDESK_MCP_TOKEN. "
            "Set PATCHDESK_RUNNER=fixture to use the labeled fixture runner instead."
        )
    return ClaudeRunner(
        image=config.agent_image,
        model=config.agent_model,
        api_key=config.anthropic_api_key,
        mcp_token=config.mcp_token,
        patchdesk_url=config.api_url,
        sandbox=sandbox,
        variant=config.agent_variant,
    )


def create_publisher(config: WorkerConfig) -> GitHubPublisher | None:
    if config.github_token is None and config.github_repo is None:
        return None
    if config.github_token is None or config.github_repo is None:
        raise ConfigError("set both PATCHDESK_GITHUB_TOKEN and PATCHDESK_GITHUB_REPO, or neither")
    return GitHubPublisher(config.github_token, config.github_repo)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="patchdesk_worker")
    parser.add_argument("--once", action="store_true", help="process at most one run, then exit")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    try:
        container_user()  # refuses root before any work is claimed
        config = WorkerConfig.from_env()
        sandbox = DockerSandbox(config.sandbox_image, config.command_timeout_seconds)
        runner = create_runner(config, sandbox)
        if isinstance(runner, ClaudeRunner):
            runner.check_engine()
        head_commit(config.target_repo_path)
        publisher = create_publisher(config)
        if publisher is not None:
            publisher.check_access()
    except (ConfigError, PublishError, RuntimeError, ValueError) as error:
        log.error("cannot start: %s", error)
        return 2
    client = PatchDeskClient(config.api_url, config.worker_token, config.worker_id)
    log.info("worker %s polling %s (runner: %s)", config.worker_id, config.api_url, runner.name)
    try:
        while True:
            claim = None
            try:
                claim = client.claim(config.lease_seconds)
                if claim is not None:
                    state = process_run(claim, client, config, runner, sandbox, publisher)
                    log.info("run %s finished: %s", claim["run"]["id"], state or "lease lost")
            except ApiError as error:
                if error.status in (401, 403):
                    log.error("the API rejected the worker token: %s", error)
                    return 2
                log.error("API error: %s", error)
            except (OSError, RuntimeError) as error:
                # The lease expires and the run is queued again; nothing is reported as done.
                log.error("worker error: %s", error)
            if args.once:
                return 0
            if claim is None:
                time.sleep(POLL_SECONDS)
    except KeyboardInterrupt:
        log.info("stopped")
        return 0


if __name__ == "__main__":
    sys.exit(main())
