"""Runs the real gateway in Node against a MOCK upstream on localhost."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from patchdesk_worker.config import REPO_ROOT
from patchdesk_worker.transcript import GatewayUsage, parse_gateway_log

from .conftest import RUN_ID, TICKET_ID

API_KEY, MCP_TOKEN, MODEL = "real-api-key", "real-mcp-token", "mock-model"


@dataclass
class Gateway:
    model_url: str = ""
    patchdesk_url: str = ""
    seen: list[tuple[str, str, dict[str, str]]] = field(default_factory=list)
    log: list[str] = field(default_factory=list)

    def usage(self) -> GatewayUsage:
        return parse_gateway_log("".join(self.log))


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def call(
    method: str, url: str, body: Any = None, headers: dict[str, str] | None = None
) -> tuple[int, str]:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, method=method, headers=headers or {})  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


@pytest.fixture
def gateway() -> Iterator[Gateway]:
    state = Gateway()

    class Upstream(BaseHTTPRequestHandler):
        def _reply(self, content_type: str, raw: bytes) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            state.seen.append(("GET", self.path, {k.lower(): v for k, v in self.headers.items()}))
            self._reply("application/json", b'{"from":"patchdesk"}')

        def do_POST(self) -> None:
            state.seen.append(("POST", self.path, {k.lower(): v for k, v in self.headers.items()}))
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            start = {"input_tokens": 100, "cache_read_input_tokens": 9_000, "output_tokens": 1}
            if body.get("stream"):
                events = [
                    {"type": "message_start", "message": {"usage": start}},
                    {"type": "message_delta", "usage": {"output_tokens": 20}},
                    {"type": "message_delta", "usage": {"output_tokens": 50}},
                ]
                raw = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events)
                self._reply("text/event-stream", raw.encode())
            else:
                self._reply("application/json", json.dumps({"usage": start}).encode())

        def log_message(self, *_: Any) -> None:
            return None

    upstream = HTTPServer(("127.0.0.1", 0), Upstream)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    upstream_url = f"http://127.0.0.1:{upstream.server_port}"
    ports = free_port(), free_port()
    process = subprocess.Popen(
        ["node", str(REPO_ROOT / "worker" / "agent" / "gateway.mjs")],
        stdout=subprocess.PIPE,
        text=True,
        env={
            **os.environ,
            "ANTHROPIC_API_KEY": API_KEY,
            "PATCHDESK_MCP_TOKEN": MCP_TOKEN,
            "GATEWAY_MODELS": MODEL,
            "GATEWAY_MODEL_UPSTREAM": upstream_url,
            "GATEWAY_PATCHDESK_UPSTREAM": upstream_url,
            "GATEWAY_TICKET_ID": TICKET_ID,
            "GATEWAY_TOKEN_BUDGET": "200",
            "GATEWAY_LIFETIME_SECONDS": "60",
            "GATEWAY_MODEL_PORT": str(ports[0]),
            "GATEWAY_PATCHDESK_PORT": str(ports[1]),
        },
    )
    assert process.stdout is not None
    for _ in range(2):
        assert '"ready"' in process.stdout.readline()
    output = process.stdout

    def collect() -> None:
        state.log.extend(iter(output.readline, ""))

    reader = threading.Thread(target=collect, daemon=True)
    reader.start()
    state.model_url, state.patchdesk_url = (f"http://127.0.0.1:{port}" for port in ports)
    yield state
    process.kill()
    process.wait(timeout=10)
    upstream.shutdown()
    upstream.server_close()


def test_replaces_the_agents_credentials_and_keeps_api_headers(gateway: Gateway) -> None:
    headers = {
        "x-api-key": "placeholder",
        "Authorization": "Bearer something",
        "anthropic-beta": "some-beta",
        "anthropic-version": "2023-06-01",
    }
    body = {"model": MODEL, "stream": True}
    status, text = call("POST", f"{gateway.model_url}/v1/messages?beta=true", body, headers)
    assert status == 200 and "message_delta" in text
    _, path, sent = gateway.seen[0]
    assert path == "/v1/messages?beta=true"
    assert sent["x-api-key"] == API_KEY
    assert "authorization" not in sent
    assert sent["anthropic-beta"] == "some-beta"

    status, _ = call(
        "GET", f"{gateway.patchdesk_url}/api/tickets/{TICKET_ID}", None, {"Authorization": "x"}
    )
    assert status == 200
    assert gateway.seen[1][2]["authorization"] == f"Bearer {MCP_TOKEN}"


def test_token_budget_counts_real_usage_and_then_refuses(gateway: Gateway) -> None:
    url, body = f"{gateway.model_url}/v1/messages", {"model": MODEL, "stream": True}
    # Each response counts 100 input + 50 output. The 9,000 cache reads are logged, not counted.
    assert call("POST", url, body)[0] == 200
    assert call("POST", url, body)[0] == 200
    status, text = call("POST", url, body)
    assert status == 400 and "budget" in text
    assert len(gateway.seen) == 2
    for _ in range(50):
        if gateway.usage().budget_exhausted:
            break
        threading.Event().wait(0.05)
    usage = gateway.usage()
    assert usage.budget_exhausted
    assert (usage.input, usage.output, usage.cache_read) == (200, 100, 18_000)
    assert usage.models == [MODEL]
    assert API_KEY not in "".join(gateway.log) and MCP_TOKEN not in "".join(gateway.log)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/v1/models"),
        ("POST", "/v1/files"),
        ("POST", "/v1/messages/batches"),
        ("POST", "/v1/messages/../files"),
        ("DELETE", "/v1/messages"),
    ],
)
def test_other_model_api_calls_are_refused(gateway: Gateway, method: str, path: str) -> None:
    assert call(method, gateway.model_url + path, {"model": MODEL})[0] == 403
    assert gateway.seen == []


def test_other_models_are_refused(gateway: Gateway) -> None:
    status, _ = call("POST", f"{gateway.model_url}/v1/messages", {"model": "expensive"})
    assert status == 403
    assert gateway.seen == []


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/tickets"),
        ("GET", f"/api/tickets/{RUN_ID}"),
        ("POST", f"/api/tickets/{TICKET_ID}/approvals"),
        ("POST", "/api/tickets"),
        ("GET", "/api/internal/jobs/claim"),
        ("GET", f"/api/tickets/{TICKET_ID}/../../internal/jobs/claim"),
        ("GET", f"/api/runs/{RUN_ID}/artifacts/{RUN_ID}"),
    ],
)
def test_patchdesk_access_is_read_only_and_limited_to_this_ticket(
    gateway: Gateway, method: str, path: str
) -> None:
    body: dict[str, str] | None = {} if method == "POST" else None
    assert call(method, gateway.patchdesk_url + path, body)[0] == 403
    assert gateway.seen == []


def test_startup_probe_is_answered_without_contacting_anyone(gateway: Gateway) -> None:
    assert call("HEAD", f"{gateway.model_url}/api/hello")[0] == 200
    assert gateway.seen == []
