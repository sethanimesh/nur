"""Check a timed automation with all WebSocket clients disconnected on the local lab."""

import asyncio
import json
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import aiohttp

BASE = "http://127.0.0.1:18123"
ACCOUNT = Path(__file__).resolve().parents[1] / ".local/lab-owner.json"


async def main():
    refresh = json.loads(ACCOUNT.read_text())["refresh"]
    async with aiohttp.ClientSession(base_url=BASE, raise_for_status=True) as client:
        token = await (
            await client.post(
                "/auth/token",
                data={
                    "client_id": BASE + "/",
                    "grant_type": "refresh_token",
                    "refresh_token": refresh,
                },
            )
        ).json()

        async def request(verb, **body):
            async with client.ws_connect("/api/websocket") as ws:
                await ws.receive_json()
                await ws.send_json({"type": "auth", "access_token": token["access_token"]})
                if (await ws.receive_json())["type"] != "auth_ok":
                    raise RuntimeError("Lab authorization failed")
                await ws.send_json(
                    {"type": "nur/" + verb, "id": 1, **({"body": body} if body else {})}
                )
                result = await ws.receive_json()
                if not result.get("success"):
                    raise RuntimeError(result["error"])
                return result["result"]

        async def change(verb, **body):
            s = await request("snapshot")
            return await request(verb, revision=s["revision"], **body)

        s = await request("snapshot")
        lamp = next(
            r
            for r in s["routes"].values()
            if r["platform"] == "template" and r["entity"] == "light.lab_lamp"
        )
        if lamp["state"] != "off" or any(lamp["id"] in d["routes"] for d in s["devices"].values()):
            raise SystemExit("The lab fixture must be off and unassigned.")
        d = await change(
            "device", action="device", name="Timer test", room="Sandbox", routes=[lamp["id"]]
        )
        task = None
        try:
            now = datetime.now(ZoneInfo("Asia/Kolkata"))
            target = (now + timedelta(minutes=1, seconds=5)).replace(second=0, microsecond=0)
            task = await change(
                "routine",
                action="save",
                name="Timer test",
                kind="routine",
                enabled=True,
                trigger={"kind": "time", "at": target.strftime("%H:%M")},
                steps=[{"op": "set", "targets": [d["id"]], "values": {"power": True}}],
            )
            print("Waiting without a connected client until", target.strftime("%H:%M"), flush=True)
            await asyncio.sleep((target - now).total_seconds() + 4)
            check = await request("snapshot")
            if check["devices"][d["id"]]["state"] != "on" or not any(
                h["label"] == "Timer test"
                and h["status"] == "confirmed"
                and datetime.fromisoformat(h["at"]) >= now
                for h in check["history"]
            ):
                raise AssertionError("The server did not confirm the scheduled command")
            print("Confirmed the scheduled action with no connected client")
        finally:
            if task:
                await change("routine", action="delete", id=task["id"])
            await request("command", requestId=d["id"], device=d["id"], values={"power": False})
            await change("device", action="remove", id=d["id"], confirm=True)


if __name__ == "__main__":
    asyncio.run(main())
