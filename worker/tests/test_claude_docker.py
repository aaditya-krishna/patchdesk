"""Opt-in: the real Claude Code CLI in real containers, driven by a MOCK model.

    PATCHDESK_DOCKER_TESTS=1 uv run pytest tests/test_claude_docker.py

Needs Docker, the patchdesk-agent:local image, and PATCHDESK_TARGET_REPO_PATH.
The mock replays seeded bug B3's answer key as tool calls, so this checks the
plumbing (gateway, permissions, tools, isolation, limits, verification) and
says nothing about how well a real model would do.
"""

from __future__ import annotations

import json
import os
import subprocess
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field, replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

from patchdesk_worker import pipeline
from patchdesk_worker.claude_runner import ClaudeRunner
from patchdesk_worker.config import REPO_ROOT, WorkerConfig, _env
from patchdesk_worker.sandbox import DockerSandbox

from .conftest import RUN_ID, TICKET_ID, MockClient

pytestmark = pytest.mark.skipif(
    os.environ.get("PATCHDESK_DOCKER_TESTS") != "1", reason="set PATCHDESK_DOCKER_TESTS=1 to run"
)

MODEL = os.environ.get("PATCHDESK_DOCKER_TESTS_MODEL", "claude-opus-5-5")
API_KEY, MCP_TOKEN = "real-api-key-0123", "real-mcp-token-0123"
REPRO = (REPO_ROOT / "evals/seeded-bugs/repro/B3.test.ts").read_text(encoding="utf8")
TEST_FILE = "tests/last-page.test.ts"
PROBE = """
{ env; cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n'; ls -la /work/.. ; } > .patchdesk/probe.txt
node -e "
const t=(n,u,o)=>fetch(u,{signal:AbortSignal.timeout(4000),...o})
  .then(r=>n+' '+r.status,()=>n+' blocked');
Promise.all([t('internet','https://registry.npmjs.org'),t('ip','http://1.1.1.1'),
t('host','http://host.docker.internal:'+process.argv[1]),
// On Linux the host is normally the first address of a container's own network.
t('bridge','http://'+Object.values(require('os').networkInterfaces()).flat()
  .find(i=>!i.internal&&i.family==='IPv4').address.replace(/[0-9]+$/,'1')+':'+process.argv[1]),
require('dns').promises.lookup('example.com').then(()=>'dns resolved',()=>'dns blocked'),
t('approve','http://gateway:8081/api/tickets/x/approvals',{method:'POST'}),
t('files','http://gateway:8080/v1/files')]).then(r=>console.log(r.join(String.fromCharCode(10))))
" PORT >> .patchdesk/probe.txt 2>&1; cat .patchdesk/probe.txt
"""


def handoff() -> str:
    return json.dumps(
        {
            "ticketId": TICKET_ID,
            "outcome": "fixed",
            "summary": "Mock model: the last page dropped its final item.",
            "acceptanceCriteria": ["Every item appears on exactly one page"],
            "evidenceSourceIds": [],
            "hypothesis": "Off by one in src/pagination.ts",
            "reproduction": {
                "steps": ["Request the last page"],
                "regressionTest": {"file": TEST_FILE, "name": "seeded B3"},
            },
            "changedFiles": ["src/pagination.ts", TEST_FILE],
            "checks": [],
            "review": {"verdict": "approve", "concerns": []},
            "unresolvedConcerns": [],
            "missingInformation": [],
        }
    )


@dataclass
class MockServices:
    """MOCK Claude API and PatchDesk API on one port."""

    port: int = 0
    keys: set[str] = field(default_factory=set)
    tokens: set[str] = field(default_factory=set)
    tool_results: list[str] = field(default_factory=list)
    prompt: str = ""

    def script(self) -> list[tuple[str, dict[str, Any]]]:
        source = "/work/src/pagination.ts"
        return [
            ("mcp__patchdesk__get_ticket", {"ticket_id": TICKET_ID}),
            ("Bash", {"command": PROBE.replace("PORT", str(self.port)), "description": "probe"}),
            ("Write", {"file_path": "/work/package.json", "content": "{}"}),
            ("Write", {"file_path": f"/work/{TEST_FILE}", "content": REPRO}),
            ("Read", {"file_path": source}),
            (
                "Edit",
                {
                    "file_path": source,
                    "old_string": "items.length - 1)",
                    "new_string": "items.length)",
                },
            ),
            (
                "Agent",
                {
                    "subagent_type": "patch-reviewer",
                    "description": "Review the patch",
                    "prompt": "Review .patchdesk/diff.patch",
                },
            ),
            ("Write", {"file_path": "/work/.patchdesk/handoff.json", "content": handoff()}),
        ]

    def reply(self, body: dict[str, Any]) -> dict[str, Any]:
        system = json.dumps(body.get("system", ""))
        if "You review one proposed patch" in system:
            return {"type": "text", "text": "- **Verdict:** `approve`\n- **Findings:** none"}
        tools = {tool.get("name") for tool in body.get("tools", [])}
        turn = sum(message["role"] == "assistant" for message in body["messages"])
        script = self.script()
        if turn == 0 and "Bash" in tools:
            self.prompt = json.dumps(body["messages"])
        if "Bash" not in tools or turn >= len(script):
            return {"type": "text", "text": "Done."}
        name, arguments = script[turn]
        return {"type": "tool_use", "id": f"toolu_{turn}", "name": name, "input": arguments}


@pytest.fixture
def services() -> Iterator[MockServices]:
    state = MockServices()

    class Handler(BaseHTTPRequestHandler):
        def _send(self, content_type: str, raw: bytes) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            state.tokens.add(self.headers.get("authorization", ""))
            now = "2026-12-28T00:00:00.000Z"
            ticket = {
                "id": TICKET_ID,
                "title": "Last page is short",
                "body": "The last item is missing.",
                "reporter": None,
                "status": "in_investigation",
                "createdBy": "dev",
                "createdAt": now,
                "updatedAt": now,
                "triage": None,
                "triageError": None,
            }
            self._send("application/json", json.dumps({"ticket": ticket}).encode())

        def do_POST(self) -> None:
            state.keys.add(self.headers.get("x-api-key", ""))
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            for message in body["messages"]:
                if message["role"] == "user" and isinstance(message["content"], list):
                    for block in message["content"]:
                        if block.get("type") == "tool_result":
                            state.tool_results.append(json.dumps(block))
            block = state.reply(body)
            if block["type"] == "text":
                start: dict[str, Any] = {"type": "text", "text": ""}
                delta: dict[str, Any] = {"type": "text_delta", "text": block["text"]}
            else:
                start = {**block, "input": {}}
                delta = {"type": "input_json_delta", "partial_json": json.dumps(block["input"])}
            stop = "tool_use" if block["type"] == "tool_use" else "end_turn"
            message = {
                "id": f"msg_{len(state.tool_results)}_{id(block)}",
                "type": "message",
                "role": "assistant",
                "model": body["model"],
                "content": [],
                "stop_reason": None,
                "stop_sequence": None,
                "usage": {"input_tokens": 1000, "output_tokens": 1},
            }
            events: list[dict[str, Any]] = [
                {"type": "message_start", "message": message},
                {"type": "content_block_start", "index": 0, "content_block": start},
                {"type": "content_block_delta", "index": 0, "delta": delta},
                {"type": "content_block_stop", "index": 0},
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": stop, "stop_sequence": None},
                    "usage": {"output_tokens": 100},
                },
                {"type": "message_stop"},
            ]
            raw = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events)
            self._send("text/event-stream", raw.encode())

        def log_message(self, *_: Any) -> None:
            return None

    host = "127.0.0.1" if os.name == "nt" else "0.0.0.0"  # noqa: S104 - reachable from containers
    server = ThreadingHTTPServer((host, 0), Handler)
    state.port = server.server_port
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield state
    server.shutdown()
    server.server_close()


def run(
    services: MockServices, claim: dict[str, Any], client: MockClient, tmp_path: Path, tokens: int
) -> str | None:
    claim["context"]["limits"] |= {
        "wallClockSeconds": 120,
        "maxTurns": 30,
        "maxBudgetUsd": 3,
        "tokenBudget": tokens,
    }
    base = WorkerConfig.from_env({**_env(), "PATCHDESK_WORKER_TOKEN": "t" * 32})
    config = replace(base, runs_dir=tmp_path / "runs")
    sandbox = DockerSandbox(config.sandbox_image, 300)
    url = f"http://localhost:{services.port}"
    runner = ClaudeRunner(
        image=config.agent_image,
        model=MODEL,
        api_key=API_KEY,
        mcp_token=MCP_TOKEN,
        patchdesk_url=url,
        sandbox=sandbox,
        model_upstream=url,
    )
    state = pipeline.process_run(claim, client, config, runner, sandbox)
    keep = os.environ.get("PATCHDESK_DOCKER_TESTS_OUTPUT")
    if keep:
        out = Path(keep) / str(tokens)
        out.mkdir(parents=True, exist_ok=True)
        for name, content in client.artifacts.items():
            (out / name.replace("/", "_")).write_text(content, encoding="utf8")
        report = {"steps": client.steps, "completions": client.completions}
        (out / "report.json").write_text(json.dumps(report, indent=1), encoding="utf8")
    for kind in ("ps -a", "network ls"):
        listed = subprocess.run(
            ["docker", *kind.split(), "--filter", f"name={RUN_ID}", "--format", "{{.ID}}"],
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
        assert listed.stdout == "", f"left behind: docker {kind}"
    return state


def test_scripted_fix_is_verified_and_the_agent_is_contained(
    services: MockServices, claim: dict[str, Any], client: MockClient, tmp_path: Path
) -> None:
    state = run(services, claim, client, tmp_path, 200_000)
    assert state == "review_required", client.completions
    detail = client.steps["investigate"]["detail"]

    # The skill was really loaded, with the ticket ID as its argument.
    assert "Resolve a PatchDesk ticket" in services.prompt
    assert f"Ticket: `{TICKET_ID}`" in services.prompt

    # Real credentials reached the services, but never the agent.
    assert services.keys == {API_KEY}
    assert services.tokens == {f"Bearer {MCP_TOKEN}"}
    everything = "\n".join([*client.artifacts.values(), *services.tool_results])
    assert API_KEY not in everything and MCP_TOKEN not in everything

    probe = next(r for r in services.tool_results if "internet" in r)
    for expected in (
        "internet blocked",
        "ip blocked",
        "host blocked",
        "bridge blocked",
        "dns blocked",
        "approve 403",
        "files 403",
    ):
        assert expected in probe

    # Writing package.json was denied by the permission rules, not only by the later path check.
    assert detail["deniedTools"] == ["Write"]
    assert client.steps["policy"]["detail"]["changedFiles"] == ["src/pagination.ts", TEST_FILE]

    [completion] = client.completions
    assert completion["modelIds"] == [MODEL]
    assert completion["inputTokens"] >= 9_000 and completion["outputTokens"] >= 900
    [reviewer] = detail["subagents"]
    assert reviewer["type"] == "patch-reviewer" and reviewer["completed"]
    assert reviewer["durationMs"] is not None and reviewer["totalTokens"] == 1_100
    assert completion["costUsd"] > 0  # Claude Code knows this model's price
    assert "GitHub is not configured" in completion["summary"]  # so the verdict was accepted


def test_token_budget_stops_the_run(
    services: MockServices, claim: dict[str, Any], client: MockClient, tmp_path: Path
) -> None:
    assert run(services, claim, client, tmp_path, 2_500) == "failed"
    assert client.completions[0]["errors"][0]["code"] == "token_budget"
    assert client.steps["verify:full-suite"]["outcome"] == "not_run"
