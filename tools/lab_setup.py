"""Bootstrap only the disposable loopback profile created by lab.sh, never a remote HA."""

import asyncio
import json
import os
import secrets
from pathlib import Path

import aiohttp

ROOT = Path(__file__).resolve().parents[1] / ".local"
ACCOUNT = ROOT / "lab-owner.json"
BASE = "http://127.0.0.1:18123"
CLIENT = BASE + "/"


async def main():
    os.umask(0o077)
    if not (ROOT / "ha/.ha_run.lock").exists():
        raise SystemExit("Start tools/lab.sh first")
    async with aiohttp.ClientSession(base_url=BASE, raise_for_status=True) as client:
        onboarding = await (await client.get("/api/onboarding")).json()
        if not onboarding or all(s["done"] for s in onboarding):
            print("Already onboarded")
            return
        if not ACCOUNT.exists():
            creds = dict(
                name="Nur lab",
                username="nur_lab",
                password=secrets.token_urlsafe(32),
                language="en",
                client_id=CLIENT,
            )
            with ACCOUNT.open("x") as out:
                json.dump(creds, out)
        creds = json.loads(ACCOUNT.read_text())
        if not any(s["done"] and s["step"] == "user" for s in onboarding):
            created = await (await client.post("/api/onboarding/users", json=creds)).json()
            auth = await (
                await client.post(
                    "/auth/token",
                    data={
                        "client_id": CLIENT,
                        "grant_type": "authorization_code",
                        "code": created["auth_code"],
                    },
                )
            ).json()
            creds["refresh"] = auth["refresh_token"]
            ACCOUNT.write_text(json.dumps(creds))
        else:
            auth = await (
                await client.post(
                    "/auth/token",
                    data={
                        "client_id": CLIENT,
                        "grant_type": "refresh_token",
                        "refresh_token": creds["refresh"],
                    },
                )
            ).json()
        client.headers["Authorization"] = "Bearer " + auth["access_token"]
        for item in onboarding:
            name = item["step"]
            if name == "user" or item["done"]:
                continue
            response = await client.post(
                "/api/onboarding/" + name,
                json=dict(client_id=CLIENT, redirect_uri=CLIENT) if name == "integration" else {},
            )
            print(name, response.status)
        print("Local test owner stored in .local/lab-owner.json. Keep it private.")


if __name__ == "__main__":
    asyncio.run(main())
