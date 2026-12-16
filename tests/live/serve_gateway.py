"""Run the real Phoenix gateway on this machine for the app's live tests.

    python tests/live/serve_gateway.py <copy of python-runtime> <data folder> <port> [--secured]

The gateway code is the real one. Only what it would reach outside is replaced,
by the gateway's own test stand-ins for the model and for Service Fusion. A
gateway that has no ``/v1/timeclock/switch`` yet gets one that stores nothing
and says so; a line on the screen tells when that happened.
Every request body is written to ``<data folder>/requests.jsonl``.
``--secured`` also sets the gateway's own token, as a deployed gateway has.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import date
from pathlib import Path

runtime, data, port = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), int(sys.argv[3])
secured = "--secured" in sys.argv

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
    SF_CLIENT_ID="made-up-id",
    SF_CLIENT_SECRET="made-up-secret",
)
if secured:
    os.environ.update(PHOENIX_TOKEN="made-up-gateway-token", PHOENIX_REQUIRE_AUTH="1")

sys.path[:0] = [str(runtime), str(runtime / "tests")]

import _fake_service_fusion as fake_sf  # noqa: E402
import uvicorn  # noqa: E402
from browser_provider import create_browser_ollama  # noqa: E402
from fastapi import Request  # noqa: E402
from phoenix.runtime.app import create_gateway  # noqa: E402
from phoenix.runtime.chat.providers import ollama  # noqa: E402
from phoenix.runtime.platforms import service_fusion  # noqa: E402

for job in fake_sf.FAKE_JOBS:
    job["start_date"] = date.today().isoformat()
service_fusion.set_test_transport(fake_sf.transport(fake_sf.create_fake_service_fusion()))
ollama.set_test_app(create_browser_ollama())

app = create_gateway()

if not any(getattr(route, "path", "") == "/v1/timeclock/switch" for route in app.routes):
    from fastapi import Depends
    from phoenix.runtime.auth.msal import require_msal

    print("this gateway has no /v1/timeclock/switch: using a stand-in that stores nothing", flush=True)

    @app.post("/v1/timeclock/switch")
    async def switch_stand_in(user=Depends(require_msal)):
        return {"stored": False, "_readiness": "scaffold", "_scaffold": True}



@app.middleware("http")
async def record(request: Request, call_next):
    body = await request.body()
    response = await call_next(request)
    if request.method != "OPTIONS":
        row = {
            "method": request.method,
            "path": request.url.path,
            "status": response.status_code,
            "body": json.loads(body) if body else None,
        }
        with (data / "requests.jsonl").open("a", encoding="utf-8") as log:
            log.write(json.dumps(row) + "\n")
    return response


uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
