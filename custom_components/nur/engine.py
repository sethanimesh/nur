"""Server-owned execution. Independent of the HA event loop adapter for deterministic tests."""

from __future__ import annotations

import asyncio
from collections import defaultdict, deque
from collections.abc import Callable
from copy import deepcopy
from datetime import UTC, datetime
from typing import Protocol

from .model import Data, Invalid, require, values


class Backend(Protocol):
    def catalog(self) -> Data: ...
    async def send(self, route: Data, data: Data) -> str: ...


def is_on(state: str) -> bool:
    return state not in ("unknown", "unavailable", "off", "standby")


def hhmm_to_minutes(value: str) -> int:
    hour, minute = value.split(":")
    return int(hour) * 60 + int(minute)


def time_in_window(start: str, end: str, current: datetime) -> bool:
    start_min = hhmm_to_minutes(start)
    end_min = hhmm_to_minutes(end)
    now_min = current.hour * 60 + current.minute
    if start_min < end_min:
        return start_min <= now_min < end_min
    return now_min >= start_min or now_min < end_min


def resolve_scene(scene: Data, current: datetime) -> tuple[list[Data], str | None]:
    """Select the active time window for a scene, or fall back to its default steps."""
    for window in scene.get("windows", []):
        if time_in_window(window["start"], window["end"], current):
            return window["steps"], window["name"]
    return scene["steps"], None


def matches_value(field: str, actual: object, want: object) -> bool:
    if actual is None:
        return False
    if field in ("brightness", "volume", "kelvin"):
        if not isinstance(actual, (int, float)) or not isinstance(want, (int, float)):
            return False
        return abs(want - actual) <= (30 if field == "kelvin" else 1)
    if field == "rgb":
        return (
            isinstance(actual, (list, tuple))
            and isinstance(want, (list, tuple))
            and len(actual) == 3
            and len(want) == 3
            and all(abs(a - b) <= 4 for a, b in zip(actual, want, strict=True))
        )
    return actual == want


def scene_delta(device: Data, requested: Data) -> Data | None:
    """Compute minimal commands needed for a scene target.

    Returns None when unavailable, {} when already matching (no switch/command),
    or only the attributes that actually differ.
    """
    state = device["state"]
    domain = device["domain"]
    current = device.get("current", {})
    controls = set(device.get("controls", []))
    unavailable = state in ("unknown", "unavailable")
    if unavailable:
        if domain == "media_player" and requested.get("power") is True:
            return dict(requested)
        return None
    currently_on = is_on(state)
    currently_off = state in ("off", "standby")
    if requested.get("power") is False:
        return {} if currently_off else {"power": False}
    if domain == "switch":
        return {} if currently_on else {"power": True}

    def unsupported(attr: str, val: object) -> bool:
        if attr not in controls:
            return True
        if attr == "playback" and val not in controls:
            return True
        if attr == "source" and val not in device.get("sources", []):
            return True
        if attr == "effect" and val not in device.get("effects", []):
            return True
        return False

    attrs = {k: v for k, v in requested.items() if k != "power" and not unsupported(k, v)}
    if domain == "light":
        if currently_off:
            return {"power": True, **attrs} if "power" in requested else (attrs or {"power": True})
        if not attrs:
            return {}
        diff: Data = {}
        for k, v in attrs.items():
            target = v
            if k == "kelvin" and "bounds" in device:
                lo, hi = device["bounds"]
                target = max(lo, min(v, hi))
            if not matches_value(k, current.get(k), target):
                diff[k] = v
        return diff
    if currently_off:
        if requested.get("power") is True:
            return {"power": True, **attrs}
        return None
    if not attrs:
        return {}
    diff = {}
    for k, v in attrs.items():
        if k in ("playback", "key") or not matches_value(k, current.get(k), v):
            diff[k] = v
    return diff


def select(device: Data, catalog: Data) -> Data:
    """Order of confirmed links is significant. The first live route supplies state."""
    routes = [catalog[k] for k in device["routes"] if k in catalog]
    primary = next((r for r in routes if r["state"] not in ("unknown", "unavailable")), None)
    result = dict(device, state="unavailable", controls=[], effects=[], sources=[], current={})
    if primary:
        result.update({k: primary[k] for k in ("state", "current")})
    for r in routes:
        for key in ("controls", "effects", "sources"):
            result[key] = list(dict.fromkeys(result[key] + r.get(key, [])))
        if "bounds" in r and "bounds" not in result:
            result["bounds"] = r["bounds"]
    return result


def condition_met(c: Data, devices: Data) -> bool | None:
    if "op" not in c:
        actual = devices.get(c["device"], {}).get("state", "unavailable")
        if actual in ("unavailable", "unknown"):
            return None
        match c["state"]:
            case "on":
                return is_on(actual)
            case "off":
                return actual in ("off", "standby")
            case _:
                return c["state"] == actual
    checks = [condition_met(x, devices) for x in c["parts"]]
    if c["op"] == "not":
        return None if checks[0] is None else not checks[0]
    if c["op"] == "all":
        return False if False in checks else (None if None in checks else True)
    return True if True in checks else (None if None in checks else False)


def dispatch_plan(
    device: Data, catalog: Data, requested: Data, room: bool
) -> list[tuple[Data, Data]]:
    """Route a capability once. Never retry on a second transport after dispatch."""
    state = device["state"]
    if room and not is_on(state) and requested.get("power") is not True:
        return []
    if (
        state in ("off", "standby")
        and device["domain"] == "media_player"
        and "power" not in requested
    ):
        return []
    routes = [catalog[k] for k in device["routes"] if k in catalog]
    planned: dict[str, tuple[Data, Data]] = {}
    for attr, val in requested.items():
        for route in routes:
            if attr not in route["controls"]:
                continue
            if route["state"] in ("unknown", "unavailable") and not (
                attr == "power" and val and device["domain"] == "media_player" and route.get("wake")
            ):
                continue
            if attr == "power" and device["domain"] == "media_player":
                if (val and is_on(state)) or (not val and state in ("off", "standby")):
                    continue
                if not route.get("wake" if val else "canOff"):
                    continue
            if attr == "playback" and val not in route["controls"]:
                continue
            if attr == "source" and val not in route.get("sources", []):
                continue
            if attr == "effect" and val not in route.get("effects", []):
                continue
            if attr == "kelvin":
                lo, hi = route["bounds"]
                val = max(lo, min(val, hi))
            planned.setdefault(route["id"], (route, {}))[1][attr] = val
            break
    return list(planned.values())


class Engine:
    def __init__(
        self,
        backend: Backend,
        config: Data,
        notify: Callable[[], None],
        now: Callable[[], datetime] | None = None,
    ):
        self.backend = backend
        self.config = config
        self.notify = notify
        self._now = now or (lambda: datetime.now().astimezone())
        self.history: list[Data] = []
        self.active: dict[str, asyncio.Task] = {}
        self._clock = 0
        self._claims: dict[str, int] = {}
        self._locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._pending: dict[str, asyncio.Task] = {}
        self._results: dict[str, Data] = {}
        self._edges: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=8))

    def devices(self) -> Data:
        catalog = self.backend.catalog()
        return {key: select(d, catalog) for key, d in self.config["devices"].items()}

    def record(self, label: str, result: str, target: str = "", detail: str = "") -> None:
        self.history.insert(
            0,
            dict(
                at=datetime.now(UTC).isoformat(),
                label=label,
                status=result,
                target=target,
                detail=detail,
            ),
        )
        del self.history[100:]
        self.notify()

    def claim(self, device: str) -> None:
        self._clock += 1
        self._claims[device] = self._clock

    def external(self, route: str, old: str, new: str, manual: bool) -> None:
        for key, device in self.config["devices"].items():
            if route not in device["routes"]:
                continue
            if manual:
                self.claim(key)
            if old == new or old in ("unknown", "unavailable") or new in ("unknown", "unavailable"):
                continue
            for r in self.config["routines"].values():
                t = r["trigger"]
                if t["kind"] == "state" and t["device"] == key and r["enabled"]:
                    if condition_met(t, {key: {"state": new}}) and not condition_met(
                        t, {key: {"state": old}}
                    ):
                        # Stop rapid cycles when multiple state triggers undo one another.
                        now = asyncio.get_running_loop().time()
                        recent = self._edges[r["id"]]
                        if len(recent) == recent.maxlen and now - recent[0] < 10:
                            self.record(r["name"], "skipped", detail="Rapid trigger loop")
                        elif self.run(r["id"]) == "started":
                            recent.append(now)

    def tick(self, now: datetime) -> None:
        for r in self.config["routines"].values():
            t = r["trigger"]
            if t["kind"] == "time" and r["enabled"] and t["at"] == now.strftime("%H:%M"):
                self.run(r["id"])

    async def _send_planned(
        self, key: str, dev: Data, catalog: Data, vals: Data, label: str, *, run: int, room: bool
    ) -> str:
        commands = dispatch_plan(dev, catalog, vals, room)
        if not commands:
            reason = (
                "Unavailable"
                if dev["state"] in ("unavailable", "unknown")
                else "Asleep or unsupported"
            )
            self.record(label, "skipped", dev["name"], reason)
            return "skipped"
        if run:
            self._claims[key] = run
        else:
            self.claim(key)
        result = "skipped"
        for route, data in commands:
            if run and self._claims.get(key, 0) > run:
                return "skipped"
            try:
                wake = route["domain"] == "media_player" and data.get("power")
                async with asyncio.timeout(42 if wake else 16):
                    result = await self.backend.send(route, data)
            except TimeoutError:
                result = "unconfirmed"
            except ConnectionError:
                result = "skipped"
            except Invalid:
                result = "failed"
            self.record(label, result, dev["name"], ", ".join(data))
            if result in ("failed", "unconfirmed"):
                return result
        return result

    async def _apply(
        self, key: str, vals: Data, label: str, *, run: int = 0, room=False, idempotent=False
    ) -> str:
        async with self._locks[key]:
            if run and self._claims.get(key, 0) > run:
                self.record(
                    label,
                    "skipped",
                    self.config["devices"].get(key, {}).get("name", "Removed"),
                    "Overridden",
                )
                return "skipped"
            catalog = self.backend.catalog()
            cfg = self.config["devices"].get(key)
            if not cfg:
                return "skipped"
            dev = select(cfg, catalog)
            effective = vals
            if idempotent:
                delta = scene_delta(dev, vals)
                if delta is None:
                    reason = (
                        "Unavailable"
                        if dev["state"] in ("unavailable", "unknown")
                        else "Asleep or unsupported"
                    )
                    self.record(label, "skipped", dev["name"], reason)
                    return "skipped"
                if not delta:
                    self.record(label, "unchanged", dev["name"], "Already set")
                    return "unchanged"
                effective = delta
            # When waking a TV alongside input/volume/mute changes, wake first then apply settings.
            if (
                dev["domain"] == "media_player"
                and effective.get("power") is True
                and not is_on(dev["state"])
                and len(effective) > 1
            ):
                rest = {k: v for k, v in effective.items() if k != "power"}
                wake_result = await self._send_planned(
                    key, dev, catalog, {"power": True}, label, run=run, room=room
                )
                if wake_result != "confirmed":
                    return wake_result
                if run and self._claims.get(key, 0) > run:
                    return "skipped"
                catalog = self.backend.catalog()
                dev = select(cfg, catalog)
                if idempotent:
                    rest = scene_delta(dev, rest) or {}
                    if not rest:
                        return "confirmed"
                return await self._send_planned(key, dev, catalog, rest, label, run=run, room=room)
            return await self._send_planned(key, dev, catalog, effective, label, run=run, room=room)

    async def command(self, body: Data) -> Data:
        ident = body.get("requestId")
        require(isinstance(ident, str) and 0 < len(ident) <= 80, "Missing request id")
        if ident in self._results:
            return self._results[ident]
        if ident in self._pending:
            return await asyncio.shield(self._pending[ident])
        value = values(body.get("values"))
        require(("room" in body) != ("device" in body), "Choose one target")
        if "room" in body:
            keys = [k for k, d in self.config["devices"].items() if d["room"] == body["room"]]
            require(keys, "Unknown room")
            keys = [k for k in keys if self.config["devices"][k]["domain"] == "light"]
            require(keys, "No lights in this room")
        else:
            require(body.get("device") in self.config["devices"], "Unknown device")
            keys = [body["device"]]

        async def issue():
            try:
                result = {}
                for key in keys:
                    status = await self._apply(key, value, "Manual", room="room" in body)
                    result[key] = status
                    if status == "failed":
                        break
                self._results[ident] = result
                if len(self._results) > 256:
                    self._results.pop(next(iter(self._results)))
                return result
            finally:
                self._pending.pop(ident, None)

        task = asyncio.create_task(issue())
        self._pending[ident] = task
        return await asyncio.shield(task)

    def run(self, rid: str) -> str:
        if rid in self.active:
            return "ignored"
        r = deepcopy(self.config["routines"].get(rid))
        require(r and r["enabled"] and not r.get("issues"), "Enable or repair the routine first")
        self._clock += 1
        number = self._clock

        async def execute_scene(scene_obj: Data, label_prefix: str) -> str | None:
            steps, window_name = resolve_scene(scene_obj, self._now())
            run_label = f"{label_prefix} ({window_name})" if window_name else label_prefix
            per_device: dict[str, list[Data]] = defaultdict(list)
            for s in steps:
                if s["op"] == "set":
                    for target in s["targets"]:
                        per_device[target].append(s["values"])

            async def run_device(target: str, entries: list[Data]) -> None:
                for vals in entries:
                    status = await self._apply(target, vals, run_label, run=number, idempotent=True)
                    if status == "failed":
                        return

            await asyncio.gather(*(run_device(t, entries) for t, entries in per_device.items()))
            return window_name

        async def execute(steps):
            for s in steps:
                match s["op"]:
                    case "delay":
                        await asyncio.sleep(s["seconds"])
                    case "set":
                        for target in s["targets"]:
                            status = await self._apply(target, s["values"], r["name"], run=number)
                            if status == "failed":
                                return False
                    case "scene":
                        scene = self.config["routines"].get(s["id"])
                        if not scene or not scene["enabled"]:
                            self.record(r["name"], "skipped", detail="Inactive scene")
                        else:
                            await execute_scene(scene, r["name"])
                    case "if":
                        outcome = condition_met(s["condition"], self.devices())
                        if outcome is None:
                            self.record(r["name"], "skipped", detail="Condition unknown")
                        elif not await execute(s["then"] if outcome else s.get("else", [])):
                            return False
            return True

        async def runner():
            try:
                if r["kind"] == "scene":
                    window_name = await execute_scene(r, r["name"])
                    self.record(r["name"], "finished", detail=window_name or "")
                elif await execute(r["steps"]):
                    self.record(r["name"], "finished")
            finally:
                if self.active.get(rid) is asyncio.current_task():
                    self.active.pop(rid, None)
                    self.notify()

        self.active[rid] = asyncio.create_task(runner(), name="nur-" + rid)
        self.notify()
        return "started"

    def cancel(self, rid: str):
        task = self.active.pop(rid, None)
        if task:
            task.cancel()
        self.notify()

    async def shutdown(self):
        tasks = [*self.active.values(), *self._pending.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
