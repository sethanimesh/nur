"""Initialize the disposable profile with a stable loopback listener before HA starts."""

import asyncio
import json
import os
from pathlib import Path

from homeassistant.components.http.config import HTTPConfigStore
from homeassistant.core import HomeAssistant


def stopped_profile():
    path = Path(__file__).resolve().parents[1] / ".local/ha"
    lock = path / ".ha_run.lock"
    if lock.exists():
        try:
            os.kill(int(json.loads(lock.read_text())["pid"]), 0)
        except ProcessLookupError:
            pass
        else:
            raise SystemExit("Stop the running lab before editing its listener.")
    return path


async def prepare(path):
    store = HTTPConfigStore(HomeAssistant(str(path)))
    await store.async_migrate_yaml({"server_host": ["127.0.0.1"], "server_port": 18123})
    if store.pending:
        await store.async_promote_pending()
    if store.stable["server_host"] != ["127.0.0.1"] or store.stable["server_port"] != 18123:
        raise RuntimeError("Refusing to run the lab outside loopback")


if __name__ == "__main__":
    asyncio.run(prepare(stopped_profile()))
