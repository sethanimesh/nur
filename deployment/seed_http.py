"""Bootstrap a fresh, stopped Home Assistant Container from the pinned image."""

import asyncio
from pathlib import Path

from homeassistant.components.http.config import HTTPConfigStore
from homeassistant.core import HomeAssistant


async def main():
    if any(
        (Path("/config") / name).exists()
        for name in (".storage/http", ".storage/auth", ".ha_run.lock")
    ):
        raise SystemExit("Refusing to replace existing settings")
    store = HTTPConfigStore(HomeAssistant("/config"))
    await store.async_migrate_yaml(
        {
            "server_host": ["127.0.0.1"],
            "server_port": 8123,
            "trusted_proxies": ["127.0.0.1"],
            "use_x_forwarded_for": True,
            "ip_ban_enabled": True,
            "login_attempts_threshold": 8,
        }
    )
    await store.async_promote_pending()
    if store.stable.get("server_host") != ["127.0.0.1"]:
        raise SystemExit("Listener verification failed")
    print("Initialized HTTP on loopback only")


if __name__ == "__main__":
    asyncio.run(main())
