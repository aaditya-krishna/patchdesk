"""Worker entry point: python -m patchdesk_worker [--once]"""

from __future__ import annotations

import argparse
import logging
import sys
import time

from .checkout import head_commit
from .config import ConfigError, WorkerConfig
from .github import GitHubPublisher
from .jobs import ApiError, PatchDeskClient
from .pipeline import process_run
from .runner import create_runner
from .sandbox import DockerSandbox

POLL_SECONDS = 3
log = logging.getLogger("patchdesk_worker")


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
        config = WorkerConfig.from_env()
        runner = create_runner(config)
        head_commit(config.target_repo_path)
        publisher = create_publisher(config)
    except (ConfigError, RuntimeError, ValueError) as error:
        log.error("cannot start: %s", error)
        return 2
    client = PatchDeskClient(config.api_url, config.worker_token, config.worker_id)
    sandbox = DockerSandbox(config.sandbox_image, config.command_timeout_seconds)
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
