"""Translate Home Assistant state and services into the limited, typed Nur API."""

from __future__ import annotations

import asyncio
from collections import deque
from time import monotonic

from homeassistant.components.media_player.const import MediaPlayerEntityFeature as Feature
from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from .engine import is_on
from .model import Data, Invalid
from .samsung import SamsungAudio

FEATURES = {
    "volume": Feature.VOLUME_SET,
    "mute": Feature.VOLUME_MUTE,
    "source": Feature.SELECT_SOURCE,
    "play": Feature.PLAY,
    "pause": Feature.PAUSE,
    "stop": Feature.STOP,
    "next": Feature.NEXT_TRACK,
    "previous": Feature.PREVIOUS_TRACK,
}
PLAYBACK = {
    "play": "media_play",
    "pause": "media_pause",
    "stop": "media_stop",
    "previous": "media_previous_track",
    "next": "media_next_track",
}


def describe(state: State, entry, remote=None) -> Data:
    a = state.attributes
    domain = state.domain
    result = {
        "id": entry.id,
        "entity": state.entity_id,
        "name": state.name,
        "platform": entry.platform,
        "domain": domain,
        "state": state.state,
    }
    controls = []
    current = {"power": is_on(state.state)}
    if domain == "switch":
        controls = ["power"]
    elif domain == "light":
        modes = set(a.get("supported_color_modes", []))
        controls = ["power"]
        if modes - {"onoff", "unknown"}:
            controls.append("brightness")
        if "color_temp" in modes:
            controls.append("kelvin")
            result["bounds"] = [
                a.get("min_color_temp_kelvin") or 2000,
                a.get("max_color_temp_kelvin") or 6500,
            ]
        if modes & {"rgb", "rgbw", "rgbww", "xy", "hs"}:
            controls.append("rgb")
        if a.get("effect_list"):
            result["effects"] = list(a["effect_list"])
            controls.append("effect")
        if a.get("brightness") is not None:
            current["brightness"] = round(a["brightness"] * 100 / 255)
        for src, dst in [
            ("color_temp_kelvin", "kelvin"),
            ("rgb_color", "rgb"),
            ("effect", "effect"),
        ]:
            if a.get(src) is not None and dst in controls:
                current[dst] = a[src]
    else:
        features = Feature(a.get("supported_features", 0))
        if features & (Feature.TURN_ON | Feature.TURN_OFF):
            controls.append("power")
        result["wake"] = bool(features & Feature.TURN_ON)
        result["canOff"] = bool(features & Feature.TURN_OFF)
        for cap, flag in FEATURES.items():
            if features & flag:
                controls.append(cap)
                if cap in PLAYBACK and "playback" not in controls:
                    controls.append("playback")
        if remote:
            controls.append("key")
            result["remote"] = remote
        if a.get("volume_level") is not None:
            current["volume"] = round(a["volume_level"] * 100)
        if a.get("is_volume_muted") is not None:
            current["mute"] = a["is_volume_muted"]
        if a.get("source"):
            current["source"] = a["source"]
        result["sources"] = list(a.get("source_list") or [])
    result.update(controls=controls, current=current)
    return result


def calls(route: Data, vals: Data):
    """Allowlisted HA actions only. Never accept arbitrary service names from the client."""
    if route["domain"] == "switch":
        if set(vals) != {"power"} or type(vals["power"]) is not bool:
            raise Invalid("Switches only support power")
        yield "switch", "turn_on" if vals["power"] else "turn_off", {}
        return
    if route["domain"] == "light":
        args = {}
        for field, params in (
            ("brightness", "brightness_pct"),
            ("kelvin", "color_temp_kelvin"),
            ("rgb", "rgb_color"),
            ("effect", "effect"),
        ):
            if field in vals:
                args[params] = vals[field]
        yield "light", "turn_on" if vals.get("power", True) else "turn_off", args
        return
    if "power" in vals:
        if vals["power"] and not route.get("wake"):
            raise Invalid("Wake unavailable")
        if not vals["power"] and not route.get("canOff"):
            raise Invalid("Power off unavailable")
        yield "media_player", "turn_on" if vals["power"] else "turn_off", {}
    if "volume" in vals:
        yield "media_player", "volume_set", {"volume_level": vals["volume"] / 100}
    if "mute" in vals:
        yield "media_player", "volume_mute", {"is_volume_muted": vals["mute"]}
    if "source" in vals:
        yield "media_player", "select_source", {"source": vals["source"]}
    if "playback" in vals and vals["playback"] in route["controls"]:
        yield "media_player", PLAYBACK[vals["playback"]], {}
    if "key" in vals:
        yield "remote", "send_command", {"command": [vals["key"]]}


def matches(current: Data, desired: Data) -> bool:
    for field, want in desired.items():
        actual = current.get(field)
        if actual is None:
            return False
        if field in ("brightness", "volume", "kelvin") and abs(want - actual) <= (
            30 if field == "kelvin" else 1
        ):
            continue
        if field == "rgb" and all(abs(a - b) <= 4 for a, b in zip(actual, want, strict=True)):
            continue
        if actual != want:
            return False
    return True


class Adapter:
    def __init__(self, hass: HomeAssistant):
        self.hass = hass
        self.registry = er.async_get(hass)
        self.sent = deque(maxlen=128)
        self.pending = {}
        self.watches = {}
        self.audio = SamsungAudio(hass)

    def catalog(self):
        entities = self.registry.entities
        remotes = {
            e.device_id: e.entity_id
            for s in self.hass.states.async_all("remote")
            if (e := entities.get(s.entity_id)) and e.device_id and e.platform == "samsungtv"
        }
        result = {}
        for domain in ("light", "media_player", "switch"):
            for s in self.hass.states.async_all(domain):
                item = entities.get(s.entity_id)
                if not item or item.disabled_by or (domain == "switch" and item.platform != "mqtt"):
                    continue
                if (
                    domain == "media_player"
                    and s.attributes.get("device_class") != "tv"
                    and item.platform != "samsungtv"
                ):
                    continue
                route = result[item.id] = describe(s, item, remotes.get(item.device_id))
                if item.platform == "samsungtv" and is_on(s.state):
                    route["current"].update(self.audio.read(item.id))
        return result

    async def sample(self, key, entity):
        entry = self.registry.entities.get(entity)
        if not entry or entry.id != key or not entry.config_entry_id:
            return {}
        config = self.hass.config_entries.async_get_entry(entry.config_entry_id)
        return await self.audio.refresh(key, config, entity)

    def changed(self, state: State, old: State | None) -> tuple[str, bool] | None:
        if state.domain not in ("light", "media_player", "switch"):
            return None
        entry = self.registry.entities.get(state.entity_id)
        if not entry:
            return None
        key = entry.id
        if entry.platform == "samsungtv" and not is_on(state.state):
            self.audio.clear(key)
        if key in self.watches:
            self.watches[key].set()
        if not old or {old.state, state.state} & {"unavailable", "unknown"}:
            return key, False
        context = state.context
        internal = context.id in self.sent or context.parent_id in self.sent
        now = describe(state, entry)["current"]
        before = describe(old, entry)["current"]
        changed = old.state != state.state or now != before
        # Ignore matching acknowledgements from devices which do not preserve HA context.
        # A different physical reading is an override, even when its source is unknown.
        desired, until = self.pending.get(key, ({}, 0))
        if (
            changed
            and not context.user_id
            and monotonic() < until
            and desired
            and matches(now, desired)
        ):
            internal = True
        return key, bool(changed and not internal)

    async def send(self, route: Data, data: Data) -> str:
        key = route["id"]
        context = Context()
        self.sent.append(context.id)
        entity = route["entity"]
        entry = self.registry.entities.get(entity)
        if not entry or entry.id != key:
            raise ConnectionError
        expected = {k: v for k, v in data.items() if k not in ("playback", "key")}
        if "playback" in data and data["playback"] not in route["controls"]:
            return "skipped"
        self.pending[key] = (expected, monotonic() + 3)
        event = self.watches[key] = asyncio.Event()
        try:
            for domain, service, args in calls(route, data):
                target = route["remote"] if domain == "remote" else entity
                await self.hass.services.async_call(
                    domain, service, {"entity_id": target, **args}, blocking=True, context=context
                )
            if not expected:
                return "sent"
            timeout = 30 if route["domain"] == "media_player" and data.get("power") else 2.5
            verify_audio = route.get("platform") == "samsungtv" and bool(
                {"volume", "mute"} & data.keys()
            )
            async with asyncio.timeout(timeout):
                while True:
                    event.clear()
                    current = self.hass.states.get(entity)
                    if current and current.state not in ("unknown", "unavailable"):
                        fields = describe(current, entry)["current"]
                        if verify_audio:
                            fields.update(await self.sample(key, entity))
                        if matches(fields, expected):
                            return "confirmed"
                    if verify_audio:
                        await asyncio.sleep(0.35)
                    else:
                        await event.wait()
        except TimeoutError:
            return "unconfirmed"
        except (HomeAssistantError, ValueError) as exc:
            now = self.hass.states.get(entity)
            if not now or now.state == "unavailable":
                raise ConnectionError from exc
            raise Invalid("Command rejected") from exc
        finally:
            self.watches.pop(key, None)
