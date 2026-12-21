"""Read speaker feedback from the paired Samsung TV on firewalled LANs."""

import asyncio
from ipaddress import IPv4Address
from time import monotonic
from urllib.parse import urlsplit

from aiohttp import ClientError
from async_upnp_client.aiohttp import AiohttpSessionRequester
from async_upnp_client.client_factory import UpnpFactory
from async_upnp_client.exceptions import UpnpError
from homeassistant.helpers.aiohttp_client import async_get_clientsession

RENDERING = "urn:schemas-upnp-org:service:RenderingControl:1"


def is_local_endpoint(host, url):
    try:
        ip = IPv4Address(host)
        endpoint = urlsplit(url)
        return (
            ip.is_private
            and not ip.is_loopback
            and not ip.is_link_local
            and not ip.is_unspecified
            and endpoint.scheme == "http"
            and endpoint.hostname == str(ip)
            and not endpoint.username
            and not endpoint.password
        )
    except ValueError, TypeError:
        return False


class SamsungAudio:
    """Only poll a configured renderer. No writes and no extra inbound ports."""

    def __init__(self, hass):
        self.hass = hass
        self._services = {}
        self._cache = {}
        self._locks = {}

    def read(self, key):
        timestamp, fields = self._cache.get(key, (0, {}))
        return fields if monotonic() - timestamp < 15 else {}

    def clear(self, key):
        self._cache.pop(key, None)

    async def _renderer(self, key, host, url):
        cached = self._services.get(key)
        if cached and cached[0] == url:
            return cached[1]
        requester = AiohttpSessionRequester(async_get_clientsession(self.hass), timeout=2)
        factory = UpnpFactory(requester, non_strict=True)
        device = await factory.async_create_device(url)
        service = device.service(RENDERING)
        if not is_local_endpoint(host, service.control_url):
            raise ValueError("Renderer does not belong to the paired TV")
        self._services[key] = (url, service)
        return service

    async def refresh(self, key, config, entity):
        if not config or config.domain != "samsungtv":
            return {}
        host = config.data.get("host")
        url = config.data.get("ssdp_rendering_control_location")
        if not url or not is_local_endpoint(host, url):
            return {}
        async with self._locks.setdefault(key, asyncio.Lock()):
            try:
                async with asyncio.timeout(3):
                    if not self._on(entity):
                        self.clear(key)
                        return {}
                    service = await self._renderer(key, host, url)
                    args = {"InstanceID": 0, "Channel": "Master"}
                    vol = await service.action("GetVolume").async_call(**args)
                    muted = await service.action("GetMute").async_call(**args)
                    level = int(vol["CurrentVolume"])
                    if not 0 <= level <= 100 or not isinstance(muted["CurrentMute"], bool):
                        raise ValueError("Invalid audio response")
                    if not self._on(entity):
                        self.clear(key)
                        return {}
                    result = {"volume": level, "mute": muted["CurrentMute"]}
                    self._cache[key] = (monotonic(), result)
                    return result
            except UpnpError, ClientError, TimeoutError, OSError, ValueError, TypeError, KeyError:
                self._services.pop(key, None)
                self.clear(key)
                return {}

    def _on(self, entity):
        state = self.hass.states.get(entity)
        return state and state.state in ("on", "playing", "paused", "idle")
