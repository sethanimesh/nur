"""Validated settings for the Nur integration. All IDs are independent of display names."""

from __future__ import annotations

import re
from copy import deepcopy
from typing import Any
from uuid import uuid4

Data = dict[str, Any]
SETTINGS = {"revision": 0, "devices": {}, "routines": {}, "layout": []}
RANGES = {"brightness": (1, 100), "kelvin": (1000, 15000), "volume": (0, 100)}
TV = {"power", "volume", "mute", "source", "playback", "key"}
LIGHT = {"power", "brightness", "kelvin", "rgb", "effect"}
TILE_SIZES = {"1x1", "2x1", "1x2", "2x2"}
SCENE_ICONS = {
    "sparkles",
    "monitor",
    "tv",
    "lamp",
    "sun",
    "moon",
    "coffee",
    "film",
    "gamepad",
    "power",
    "bed",
    "briefcase",
    "zap",
    "clock",
    "workflow",
}
KEYS = {
    "KEY_UP",
    "KEY_DOWN",
    "KEY_LEFT",
    "KEY_RIGHT",
    "KEY_ENTER",
    "KEY_RETURN",
    "KEY_HOME",
    "KEY_MENU",
    "KEY_EXIT",
    "KEY_CHUP",
    "KEY_CHDOWN",
    "KEY_VOLUP",
    "KEY_VOLDOWN",
}
STATES = {"on", "off", "playing", "paused", "idle"}


class Invalid(ValueError):
    """The user can correct this request."""


def require(ok: object, message: str) -> None:
    if not ok:
        raise Invalid(message)


def name(value: object) -> str:
    require(
        isinstance(value, str) and 0 < len(value.strip()) <= 60,
        "Enter a name of 1 to 60 characters",
    )
    return value.strip()


def values(obj: Data) -> Data:
    require(
        isinstance(obj, dict) and obj and not obj.keys() - (TV | LIGHT),
        "Choose a supported control",
    )
    for k, v in obj.items():
        if k in RANGES:
            lo, hi = RANGES[k]
            require(type(v) is int and lo <= v <= hi, f"{k} must be between {lo} and {hi}")
        elif k in {"power", "mute"}:
            require(type(v) is bool, "Choose on or off")
        elif k == "rgb":
            require(
                isinstance(v, list)
                and len(v) == 3
                and all(type(n) is int and 0 <= n <= 255 for n in v),
                "Invalid colour",
            )
        elif k == "playback":
            require(v in ("play", "pause", "stop", "next", "previous"), "Invalid playback action")
        elif k == "key":
            require(v in KEYS, "Invalid remote key")
        else:
            require(isinstance(v, str) and 0 < len(v) <= 150, "Invalid source or effect")
    require(len({"rgb", "kelvin", "effect"} & obj.keys()) <= 1, "Select one colour mode")
    require(obj.get("power") is not False or len(obj) == 1, "Power off is a separate step")
    return obj


def condition(c: Data, devices: Data, depth=0) -> set[str]:
    require(isinstance(c, dict) and depth < 6, "Invalid condition depth")
    if "op" in c:
        parts = c.get("parts")
        require(
            c["op"] in ("all", "any", "not") and isinstance(parts, list) and 1 <= len(parts) <= 16,
            "Choose conditions",
        )
        require(c["op"] != "not" or len(parts) == 1, "NOT requires one condition")
        return set().union(*(condition(p, devices, depth + 1) for p in parts))
    require(
        c.get("device") in devices and c.get("state") in STATES, "Invalid condition target or state"
    )
    return {c["device"]}


def validate_routine(r: Data, config: Data) -> None:
    require(isinstance(r, dict), "Invalid routine")
    r["name"] = name(r.get("name"))
    devices = config["devices"]
    require(
        r.get("kind") in ("scene", "routine") and type(r.get("enabled")) is bool, "Invalid type"
    )
    trigger = r.get("trigger", {})
    require(
        isinstance(trigger, dict) and trigger.get("kind") in ("manual", "time", "state"),
        "Invalid trigger",
    )
    if trigger["kind"] == "time":
        require(
            re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", trigger.get("at", "")), "Choose a daily time"
        )
    if trigger["kind"] == "state":
        require("op" not in trigger, "Choose one device to trigger the routine")
        condition(trigger, devices)
    require(r["kind"] != "scene" or trigger["kind"] == "manual", "Scenes must use manual triggers")
    if "icon" in r and r["icon"] is not None:
        require(
            r["icon"] in SCENE_ICONS,
            "Invalid scene icon" if r["kind"] == "scene" else "Invalid automation icon",
        )
    elif "icon" in r:
        del r["icon"]
    count = 0

    def check(steps, depth=0):
        nonlocal count
        require(
            isinstance(steps, list) and steps and depth <= 5, "Add at least one step to each branch"
        )
        for s in steps:
            count += 1
            require(count <= 160 and isinstance(s, dict), "Invalid or excessive steps")
            op = s.get("op")
            require(r["kind"] != "scene" or op == "set", "Scenes can contain device actions only")
            if op == "set":
                t = s.get("targets")
                require(
                    isinstance(t, list)
                    and 0 < len(t) <= 100
                    and len(set(t)) == len(t)
                    and all(k in devices for k in t),
                    "Choose one or more active devices",
                )
                values(s.get("values"))
            elif op == "delay":
                require(
                    type(s.get("seconds")) is int and 1 <= s["seconds"] <= 86400,
                    "Delays must be 1 to 86400 seconds",
                )
            elif op == "if":
                condition(s.get("condition"), devices)
                check(s.get("then"), depth + 1)
                require(isinstance(s.get("else", []), list), "Invalid else branch")
                if s.get("else"):
                    check(s["else"], depth + 1)
            elif op == "scene":
                scene = config["routines"].get(s.get("id"))
                require(
                    scene
                    and scene["kind"] == "scene"
                    and scene["id"] != r["id"]
                    and not scene.get("issues"),
                    "Invalid scene",
                )
            else:
                raise Invalid("Unknown step")

    check(r.get("steps"))
    if "windows" in r:
        raw_windows = r["windows"]
        if raw_windows is None or raw_windows == []:
            del r["windows"]
        else:
            require(r["kind"] == "scene", "Only scenes support time windows")
            require(
                isinstance(raw_windows, list) and len(raw_windows) <= 12,
                "Scenes support up to 12 time windows",
            )
            seen_ids: set[str] = set()
            cleaned_windows: list[Data] = []
            for raw in raw_windows:
                require(isinstance(raw, dict), "Invalid time window")
                w_name = name(raw.get("name"))
                start = raw.get("start")
                end = raw.get("end")
                require(
                    isinstance(start, str)
                    and isinstance(end, str)
                    and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start)
                    and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", end)
                    and start != end,
                    "Choose distinct start and end times",
                )
                wid = raw.get("id")
                if wid is None or wid == "":
                    wid = uuid4().hex
                require(
                    isinstance(wid, str) and 0 < len(wid) <= 60 and wid not in seen_ids,
                    "Invalid time window id",
                )
                seen_ids.add(wid)
                w_steps = raw.get("steps")
                check(w_steps)
                cleaned_windows.append(
                    {"id": wid, "name": w_name, "start": start, "end": end, "steps": w_steps}
                )
            r["windows"] = cleaned_windows


def branches(steps):
    for step in steps:
        yield step
        if step["op"] == "if":
            yield from branches(step["then"])
            yield from branches(step.get("else", []))


def uses(c: Data, device: str) -> bool:
    return c.get("device") == device or any(uses(p, device) for p in c.get("parts", []))


def removal(config: Data, device: str) -> list[Data]:
    """Modify a private copy. Never drop conditions to make an old rule runnable."""
    report = []
    for r in sorted(config["routines"].values(), key=lambda r: r["kind"] != "scene"):
        pause = r["trigger"].get("device") == device
        changed = False

        def clean(steps):
            nonlocal pause, changed
            result = []
            for s in steps:
                if s["op"] == "if":
                    pause |= uses(s["condition"], device)
                    s["then"] = clean(s["then"])
                    if s.get("else"):
                        s["else"] = clean(s["else"])
                    pause |= not s["then"]
                if s["op"] == "scene" and config["routines"][s["id"]].get("issues"):
                    pause = True
                if s["op"] == "set" and device in s["targets"]:
                    changed = True
                    s["targets"].remove(device)
                    if not s["targets"]:
                        continue
                result.append(s)
            return result

        r["steps"] = clean(r["steps"])
        if changed and not any(s["op"] in ("set", "scene") for s in branches(r["steps"])):
            pause = True
        for w in r.get("windows", []):
            prev_changed = changed
            changed = False
            w["steps"] = clean(w["steps"])
            if changed and not any(s["op"] == "set" for s in w["steps"]):
                pause = True
            changed = changed or prev_changed
        if pause:
            r["enabled"] = False
            r["issues"] = "Review removed device"
        if changed or pause:
            report.append(
                {
                    "name": r["name"],
                    "change": "Paused for review" if pause else "Removed device from actions",
                }
            )
    del config["devices"][device]
    return report


def validate_layout(items: object, config: Data) -> list[Data]:
    require(isinstance(items, list) and len(items) <= 200, "Invalid layout")
    devices = config["devices"]
    rules = config["routines"]
    seen: set[tuple[str, str]] = set()
    cleaned: list[Data] = []
    for raw in items:
        require(isinstance(raw, dict), "Invalid layout item")
        kind = raw.get("kind")
        ident = raw.get("id")
        size = raw.get("size")
        hidden = raw.get("hidden", False)
        require(kind in ("device", "scene", "routine"), "Invalid layout item type")
        require(isinstance(ident, str) and ident, "Invalid layout item target")
        require(size in TILE_SIZES, "Invalid tile size")
        require(type(hidden) is bool, "Invalid layout visibility")
        if kind == "device":
            require(ident in devices, "Unknown device in layout")
        else:
            target = rules.get(ident)
            require(target and target["kind"] == kind, f"Unknown {kind} in layout")
        pair = (kind, ident)
        require(pair not in seen, "Duplicate item in layout")
        seen.add(pair)
        entry: Data = {"kind": kind, "id": ident, "size": size}
        if hidden:
            entry["hidden"] = True
        cleaned.append(entry)
    return cleaned


def default_device_size(route: Data | None) -> str:
    if route and route.get("domain") == "light" and "brightness" in route.get("controls", []):
        return "1x2"
    return "1x1"


def update(original: Data, request: Data, catalog: Data) -> tuple[Data, Data]:
    require(
        request.get("revision") == original["revision"],
        "Settings changed on another screen. Reload and review your edit.",
    )
    cfg = deepcopy(original)
    cfg.setdefault("layout", [])
    action = request.get("action")
    key = request.get("id")
    devices = cfg["devices"]
    rules = cfg["routines"]
    layout = cfg["layout"]
    result = {}
    if action == "device":
        item = devices.get(key)
        require(item is not None or key is None, "Unknown device")
        routes = request.get("routes")
        require(
            isinstance(routes, list) and 1 <= len(routes) <= 8 and len(routes) == len(set(routes)),
            "Invalid device connection",
        )
        require(not item or routes[0] == item["routes"][0], "Replacements need a new device")
        require(
            len(routes) == 1
            or item
            and item["routes"] == routes
            or request.get("confirmLink") is True,
            "Confirm before linking devices",
        )
        used = {x for k, d in devices.items() if k != key for x in d["routes"]}
        require(not used.intersection(routes), "Connection already assigned")
        require(
            all(x in catalog or item and x in item["routes"] for x in routes),
            "Connection no longer available",
        )
        domain = item["domain"] if item else catalog[routes[0]]["domain"]
        require(domain != "switch" or len(routes) == 1, "Each outlet needs its own device")
        require(
            all(catalog[x]["domain"] == domain for x in routes if x in catalog),
            "Device types differ",
        )
        is_new = item is None
        key = key or uuid4().hex
        devices[key] = {
            "id": key,
            "name": name(request.get("name")),
            "room": name(request.get("room")),
            "routes": routes,
            "domain": domain,
        }
        if is_new and layout and not any(x["kind"] == "device" and x["id"] == key for x in layout):
            layout.append(
                {
                    "kind": "device",
                    "id": key,
                    "size": default_device_size(catalog.get(routes[0])),
                }
            )
        join = request.get("join", [])
        require(
            isinstance(join, list) and len(set(join)) == len(join), "Invalid routine membership"
        )
        for rid in join:
            require(
                not item and rid in rules and not rules[rid].get("issues"),
                "Invalid routine membership",
            )
            matched = False
            for step in branches(rules[rid]["steps"]):
                if step["op"] == "set" and any(
                    devices[target]["domain"] == domain for target in step["targets"]
                ):
                    require(len(step["targets"]) < 100, "This action already targets 100 devices")
                    step["targets"].append(key)
                    matched = True
            require(matched, "No matching steps to join")
    elif action == "remove":
        require(key in devices, "Unknown device")
        result["impact"] = removal(cfg, key)
        if request.get("confirm") is not True:
            return original, result
        cfg["layout"] = [x for x in layout if not (x["kind"] == "device" and x["id"] == key)]
    elif action == "save":
        require(key is None or key in rules, "Unknown routine")
        is_new = key is None
        key = key or uuid4().hex
        r = {k: deepcopy(request[k]) for k in ("name", "trigger", "kind", "steps", "enabled")}
        if "icon" in request and request["icon"] is not None:
            r["icon"] = request["icon"]
        if "windows" in request and request["windows"] is not None:
            r["windows"] = deepcopy(request["windows"])
        r["id"] = key
        require(key not in rules or r["kind"] == rules[key]["kind"], "Cannot change a routine type")
        validate_routine(r, cfg)
        rules[key] = r
        kind = r["kind"]
        default_shown = kind == "scene" or r["trigger"]["kind"] == "manual"
        show_on_home = request.get("showOnHome")
        if show_on_home is not None:
            require(type(show_on_home) is bool, "Invalid Home visibility")
        existing = next((x for x in layout if x["kind"] == kind and x["id"] == key), None)
        if existing is not None:
            if show_on_home is True:
                existing.pop("hidden", None)
            elif show_on_home is False:
                existing["hidden"] = True
        elif show_on_home is False:
            if layout or default_shown:
                layout.append({"kind": kind, "id": key, "size": "1x1", "hidden": True})
        elif show_on_home is True:
            if layout or not default_shown:
                layout.append({"kind": kind, "id": key, "size": "1x1"})
        elif is_new and layout:
            entry: Data = {"kind": kind, "id": key, "size": "1x1"}
            if not default_shown:
                entry["hidden"] = True
            layout.append(entry)
    elif action == "delete":
        require(key in rules, "Unknown routine")
        require(
            not any(
                s.get("id") == key and s["op"] == "scene"
                for r in rules.values()
                for s in branches(r["steps"])
            ),
            "Remove this scene from its routines first",
        )
        del rules[key]
        cfg["layout"] = [
            x for x in layout if not (x["kind"] in ("scene", "routine") and x["id"] == key)
        ]
    elif action == "layout":
        cfg["layout"] = validate_layout(request.get("layout"), cfg)
        key = "layout"
    else:
        raise Invalid("Unknown change")
    cfg["revision"] += 1
    return cfg, dict(result, id=key)
