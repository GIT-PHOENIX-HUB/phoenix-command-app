"""Run the real Phoenix gateway on this machine for the app's live tests.

    python tests/live/serve_gateway.py <copy of python-runtime> <data folder> <port> [--secured] [--workers N] [--clock]

The gateway code is the real one. Only what it would reach outside is replaced,
by the gateway's own test stand-ins for the model and for Service Fusion.
Sign-ins are real too, from a made-up tenant with its own key. The ids and
tokens of made-up workers, of one made-up reviewer and an expired token are
written to ``<data folder>/tokens.json``.
Every request body is written to ``<data folder>/requests.jsonl``.
``--secured`` also sets the gateway's own token, as a deployed gateway has.
``--workers N`` makes N made-up workers instead of 40.
``--clock`` gives the field records the time written in ``<data folder>/clock.txt``
instead of this machine's, so tests/live/days.js can run whole days in seconds.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import date, datetime
from pathlib import Path

runtime, data, port = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), int(sys.argv[3])
secured = "--secured" in sys.argv
count = int(sys.argv[sys.argv.index("--workers") + 1]) if "--workers" in sys.argv else 40

WORKERS = [f"aaaaaaaa-0000-4000-8000-{number:012d}" for number in range(1, count + 1)]
REVIEWER = "bbbbbbbb-0000-4000-8000-000000000001"

home = data / "home"
(home / "memory").mkdir(parents=True, exist_ok=True)
(home / "shop").mkdir(exist_ok=True)
(home / "shop" / "torque-values.md").write_text("# Torque values\n\nSample text for tests.\n", encoding="utf-8")
(home / "memory" / "tool-list.md").write_text("Sample tool list for tests.\n", encoding="utf-8")

for name in [key for key in os.environ if key.startswith(("PHOENIX_", "SF_", "ANTHROPIC_", "OPENAI_"))]:
    os.environ.pop(name)
os.environ.update(
    PHOENIX_HOME=str(home),
    PHOENIX_MEMORY_DIR=str(home / "memory"),
    PHOENIX_PROVIDER="ollama",
    PHOENIX_MSAL_TENANT_ID="11111111-2222-3333-4444-555555555555",
    PHOENIX_MSAL_CLIENT_ID="66666666-7777-8888-9999-aaaaaaaaaaaa",
    PHOENIX_FIELD_WORKERS=",".join(WORKERS),
    PHOENIX_FIELD_REVIEWERS=REVIEWER,
    SF_CLIENT_ID="made-up-id",
    SF_CLIENT_SECRET="made-up-secret",
)
if secured:
    os.environ.update(PHOENIX_TOKEN="made-up-gateway-token", PHOENIX_REQUIRE_AUTH="1")

sys.path[:0] = [str(runtime), str(runtime / "tests")]

import _fake_service_fusion as fake_sf  # noqa: E402
import _field_identity as identity  # noqa: E402
import httpx  # noqa: E402
import uvicorn  # noqa: E402
from browser_provider import create_browser_ollama  # noqa: E402
from fastapi import Request  # noqa: E402
from phoenix.runtime.app import create_gateway  # noqa: E402
from phoenix.runtime.auth import msal  # noqa: E402
from phoenix.runtime.chat.providers import ollama  # noqa: E402
from phoenix.runtime.platforms import service_fusion  # noqa: E402

for job in fake_sf.FAKE_JOBS:
    job["start_date"] = date.today().isoformat()
service_fusion.set_test_transport(fake_sf.transport(fake_sf.create_fake_service_fusion()))
ollama.set_test_app(create_browser_ollama())

msal.set_test_transport(httpx.MockTransport(identity.KeyServer()))
(data / "tokens.json").write_text(json.dumps({
    "workers": [{"id": worker, "token": identity.token(worker)} for worker in WORKERS],
    "reviewer": {"id": REVIEWER, "token": identity.token(REVIEWER)},
    "expired": identity.token(exp=1_700_000_000, nbf=1_699_990_000),
}), encoding="utf-8")

app = create_gateway()

if "--clock" in sys.argv:
    from phoenix.runtime.field_records import get_field_store  # noqa: E402

    get_field_store()._now = lambda: datetime.fromisoformat((data / "clock.txt").read_text(encoding="utf-8").strip())

@app.middleware("http")
async def record(request: Request, call_next):
    body = await request.body()
    response = await call_next(request)
    if request.method != "OPTIONS":
        row = {
            "method": request.method,
            "path": request.url.path,
            "status": response.status_code,
            "body": json.loads(body) if body and "json" in request.headers.get("content-type", "") else None,
        }
        with (data / "requests.jsonl").open("a", encoding="utf-8") as log:
            log.write(json.dumps(row) + "\n")
    return response


uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
