"""Nur. Authenticated local commands, discovery, storage and live updates."""

import asyncio
import json
from copy import deepcopy
from datetime import timedelta
from time import monotonic

from homeassistant.components import websocket_api as ws
from homeassistant.const import EVENT_HOMEASSISTANT_STOP, EVENT_STATE_CHANGED
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_change, async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .adapter import Adapter
from .engine import Engine
from .model import SETTINGS, Invalid, require, update
from .pairing import pair

DOMAIN = "nur"
CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)
COMMANDS = ("snapshot", "subscribe", "device", "command", "routine", "layout", "history", "pair")
VERSION = 1


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    settings = Store(hass, 1, "nur.settings")
    history = Store(hass, 1, "nur.history")
    model = await settings.async_load() or deepcopy(SETTINGS)
    model.setdefault("layout", [])
    adapter = Adapter(hass)
    listeners = set()
    writing = asyncio.Lock()
    pairing = asyncio.Lock()
    queue = None
    revision = 0

    def snapshot():
        return {
            **engine.config,
            "layout": engine.config.get("layout", []),
            "timezone": str(hass.config.time_zone),
            "devices": engine.devices(),
            "routes": adapter.catalog(),
            "active": list(engine.active),
            "history": engine.history[:40],
            "api": VERSION,
            "sequence": revision,
        }

    @callback
    def announce():
        nonlocal queue, revision
        queue = None
        revision += 1
        if listeners:
            data = snapshot()
            for connection, mid in tuple(listeners):
                if connection.user.is_admin:
                    connection.send_event(mid, data)

    @callback
    def notify():
        nonlocal queue
        if queue is None:
            queue = hass.loop.call_later(0.08, announce)

    engine = Engine(adapter, model, notify, now=dt_util.now)
    engine.history = await history.async_load() or []
    hass.data[DOMAIN] = engine
    sampling = asyncio.Lock()

    async def sample_audio(_now=None):
        if sampling.locked() or not (listeners or engine.active):
            return
        async with sampling:
            linked = {
                route for device in engine.config["devices"].values() for route in device["routes"]
            }
            for key, route in adapter.catalog().items():
                if (
                    key not in linked
                    or route["platform"] != "samsungtv"
                    or route["domain"] != "media_player"
                    or key in adapter.watches
                ):
                    continue
                previous = adapter.audio.read(key)
                current = await adapter.sample(key, route["entity"])
                if previous != current:
                    if previous and current and key not in adapter.watches:
                        wanted, until = adapter.pending.get(key, ({}, 0))
                        if monotonic() >= until or not any(k in wanted for k in current):
                            engine.external(key, route["state"], route["state"], True)
                    notify()

    audio_timer = async_track_time_interval(hass, sample_audio, timedelta(seconds=6))

    @callback
    def state_changed(event):
        if not event.data["entity_id"].startswith(
            ("light.", "media_player.", "remote.", "switch.")
        ):
            return
        old = event.data.get("old_state")
        new = event.data.get("new_state")
        if new and (matched := adapter.changed(new, old)) and old:
            engine.external(matched[0], old.state, new.state, matched[1])
        notify()

    unsub = hass.bus.async_listen(EVENT_STATE_CHANGED, state_changed)

    @callback
    def tick(now):
        engine.tick(now)

    timer = async_track_time_change(hass, tick, second=0)

    async def stop(event):
        unsub()
        timer()
        audio_timer()
        await engine.shutdown()
        if queue:
            queue.cancel()
        await history.async_save(engine.history)

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop)

    async def handle(hass, connection, msg):
        command = msg["type"].split("/")[1]
        mid = msg["id"]
        body = msg.get("body", {})
        try:
            require(len(json.dumps(body)) <= 65536, "Request too large")
            match command:
                case "subscribe":
                    listener = (connection, mid)
                    listeners.add(listener)
                    connection.subscriptions[mid] = lambda: listeners.discard(listener)
                    connection.send_result(mid)
                    connection.send_event(mid, snapshot())
                    hass.async_create_task(sample_audio())
                    return
                case "pair":
                    require(not pairing.locked(), "Pairing is already in progress")
                    async with pairing:
                        data = await pair(hass, body)
                        notify()
                case "snapshot":
                    data = snapshot()
                case "history":
                    data = engine.history
                case "command":
                    data = await engine.command(body)
                case "routine" if body.get("action") == "run":
                    data = {"status": engine.run(body["id"])}
                case "routine" if body.get("action") == "cancel":
                    engine.cancel(body["id"])
                    data = {}
                case "device" | "routine" | "layout":
                    async with writing:
                        if command == "layout":
                            payload = {**body, "action": "layout"}
                        else:
                            permitted = (
                                ("device", "remove") if command == "device" else ("save", "delete")
                            )
                            require(body.get("action") in permitted, "Unknown action")
                            payload = body
                        cfg, data = update(engine.config, payload, adapter.catalog())
                        if cfg is not engine.config:
                            await settings.async_save(cfg)
                            for rid in list(engine.active):
                                if cfg["routines"].get(rid) != engine.config["routines"][rid]:
                                    engine.cancel(rid)
                            engine.config = cfg
                            notify()
                case _:
                    raise Invalid("Unknown command")
            connection.send_result(mid, data)
        except Invalid as exc:
            connection.send_error(mid, "invalid_request", str(exc))
        except KeyError, ValueError, TypeError, AttributeError, RecursionError:
            connection.send_error(mid, "invalid_request", "Invalid request fields")

    for verb in COMMANDS:
        schema = {"type": "nur/" + verb}
        if verb not in ("subscribe", "snapshot", "history"):
            schema["body"] = dict
        handler = ws.websocket_command(schema)(ws.require_admin(ws.async_response(handle)))
        ws.async_register_command(hass, handler)
    return True
