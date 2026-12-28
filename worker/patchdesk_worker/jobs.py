"""Client for PatchDesk's internal worker API: claim, heartbeat (lease), steps, artifacts, complete.

The worker never touches the database. Every write goes through these narrowly
scoped endpoints, authenticated with the worker token.
"""

from __future__ import annotations

import json
import logging
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any, cast

REQUEST_TIMEOUT_SECONDS = 30

log = logging.getLogger("patchdesk_worker")


class ApiError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"HTTP {status}: {message}")
        self.status = status


class LeaseLostError(Exception):
    """The worker no longer holds the run's lease; it must stop work on that run."""


def now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


class PatchDeskClient:
    def __init__(self, base_url: str, token: str, worker_id: str) -> None:
        if not base_url.startswith(("http://", "https://")):
            raise ValueError("API URL must be http(s)")
        self.base_url = base_url.rstrip("/")
        self._token = token
        self.worker_id = worker_id

    def _request(self, method: str, path: str, body: dict[str, Any]) -> tuple[int, Any]:
        data = json.dumps(body).encode("utf8")
        request = urllib.request.Request(  # noqa: S310 - scheme checked in __init__
            f"{self.base_url}{path}",
            data=data,
            method=method,
            headers={
                "Authorization": f"Bearer {self._token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:  # noqa: S310
                raw = response.read()
                return response.status, json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf8", "replace")[:500]
            if error.code == 409:
                raise LeaseLostError(detail) from error
            raise ApiError(error.code, detail) from error

    def claim(self, lease_seconds: int) -> dict[str, Any] | None:
        status, body = self._request(
            "POST",
            "/api/internal/jobs/claim",
            {"workerId": self.worker_id, "leaseSeconds": lease_seconds},
        )
        return None if status == 204 else cast(dict[str, Any], body)

    def heartbeat(self, run_id: str, lease_seconds: int) -> None:
        self._request(
            "POST",
            f"/api/internal/runs/{run_id}/heartbeat",
            {"workerId": self.worker_id, "leaseSeconds": lease_seconds},
        )

    def put_step(self, run_id: str, step: dict[str, Any]) -> None:
        self._request(
            "PUT", f"/api/internal/runs/{run_id}/steps", {"workerId": self.worker_id, **step}
        )

    def put_artifact(
        self, run_id: str, kind: str, name: str, content: str, content_type: str
    ) -> None:
        self._request(
            "PUT",
            f"/api/internal/runs/{run_id}/artifacts",
            {
                "workerId": self.worker_id,
                "kind": kind,
                "name": name,
                "contentType": content_type,
                "content": content,
            },
        )

    def complete(self, run_id: str, result: dict[str, Any]) -> None:
        self._request(
            "POST", f"/api/internal/runs/{run_id}/complete", {"workerId": self.worker_id, **result}
        )


class Heartbeat:
    """Renews the lease on a background thread. Records a lost lease instead of raising."""

    def __init__(
        self,
        renew: Callable[[], None],
        interval_seconds: float,
    ) -> None:
        self._renew = renew
        self._interval = interval_seconds
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="patchdesk-heartbeat", daemon=True)
        self.lost: str | None = None

    def _loop(self) -> None:
        while not self._stop.wait(self._interval):
            try:
                self._renew()
            except LeaseLostError as error:
                self.lost = str(error)
                return
            except Exception as error:  # network blips: keep trying until the lease expires
                log.warning("heartbeat failed, retrying: %s", error)

    def __enter__(self) -> Heartbeat:
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join(timeout=5)
