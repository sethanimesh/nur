"""Behavioural tests use a fake transport. No physical devices are contacted."""

import asyncio
from copy import deepcopy
from datetime import datetime

import pytest

from custom_components.nur.engine import Engine, condition_met
from custom_components.nur.model import SETTINGS, Invalid, update, values


def endpoint(key, state="on", domain="light", **kwargs):
    return {
        "id": key,
        "domain": domain,
        "current": {},
        "state": state,
        "controls": ["power", "brightness"],
        **kwargs,
    }


class Fake:
    def __init__(self):
        self.catalogue = {k: endpoint(k) for k in ["a", "b", "c"]}
        self.calls = []
        self.outcomes = {}

    def catalog(self):
        return self.catalogue

    async def send(self, route, data):
        key = route["id"]
        self.calls.append((key, data))
        outcome = self.outcomes.get(key, "confirmed")
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def edit(e, action, **fields):
    e.config, result = update(
        e.config, dict(action=action, revision=e.config["revision"], **fields), e.backend.catalog()
    )
    return result


def add(e, k, **opts):
    return edit(e, "device", name=k, room="Study", routes=[k], **opts)["id"]


def action(*ids, **kwargs):
    return dict(op="set", targets=list(ids), values=kwargs or {"power": True})


def rule(e, *steps, trigger=None, kind="routine", name="Test"):
    return edit(
        e,
        "save",
        kind=kind,
        steps=list(steps),
        name=name,
        enabled=True,
        trigger=trigger or {"kind": "manual"},
    )["id"]


@pytest.fixture
def engine():
    return Engine(Fake(), deepcopy(SETTINGS), lambda: None)


async def run(e, key):
    assert e.run(key) == "started"
    await e.active[key]


@pytest.mark.parametrize(
    "bad",
    [
        {},
        {"power": "on"},
        {"volume": -1},
        {"brightness": 0},
        {"brightness": True},
        {"rgb": [1, 1, 999]},
        {"key": "KEY_POWER"},
        {"kelvin": 7000, "rgb": [2, 3, 1]},
        {"power": False, "brightness": 10},
    ],
)
def test_reject_bad_commands(bad):
    with pytest.raises(Invalid):
        values(bad)


def test_device_setup_does_not_expand_routines_implicitly(engine):
    a = add(engine, "a")
    rid = rule(engine, action(a))
    add(engine, "b")
    c = add(engine, "c", join=[rid])
    assert engine.config["routines"][rid]["steps"][0]["targets"] == [a, c]
    with pytest.raises(Invalid, match="already assigned"):
        add(engine, "a")
    with pytest.raises(Invalid, match="another screen"):
        update(engine.config, {"revision": 0}, {})
    with pytest.raises(Invalid, match="Replacements"):
        edit(engine, "device", id=a, routes=["b"], name="B", room="Other")
    edit(engine, "device", id=a, routes=["a"], name="A", room="Other")
    assert engine.devices()[a]["room"] == "Other"
    assert engine.config["routines"][rid]["steps"][0]["targets"] == [a, c]


def test_remove_preserves_safety_and_does_not_reassign_replacement(engine):
    a, b = add(engine, "a"), add(engine, "b")
    watch = rule(engine, action(b), trigger={"kind": "state", "device": a, "state": "off"})
    shared = rule(engine, action(a, b))
    scene = rule(engine, action(a), kind="scene")
    dependent = rule(engine, dict(op="scene", id=scene))
    revision = engine.config["revision"]
    preview = edit(engine, "remove", id=a)
    assert len(preview["impact"]) == 4
    assert engine.config["revision"] == revision
    assert a in engine.devices()
    edit(engine, "remove", id=a, confirm=True)
    assert a not in engine.devices()
    rules = engine.config["routines"]
    assert not any(rules[i]["enabled"] for i in (watch, scene, dependent))
    assert rules[shared]["steps"] == [action(b)]
    assert add(engine, "a") != a
    assert rules[shared]["steps"] == [action(b)]


async def test_ask_before_link_and_route_capability_once(engine):
    fields = {"name": "A", "room": "Study", "routes": ["a", "b"]}
    with pytest.raises(Invalid, match="Confirm"):
        edit(engine, "device", **fields)
    target = edit(engine, "device", confirmLink=True, **fields)["id"]
    engine.backend.catalogue["b"]["controls"].append("rgb")
    body = dict(requestId="r", device=target, values={"brightness": 10, "rgb": [1, 2, 3]})
    results = await asyncio.gather(engine.command(body), engine.command(body))
    assert results[0] == results[1] == await engine.command(body)
    assert engine.backend.calls == [("a", {"brightness": 10}), ("b", {"rgb": [1, 2, 3]})]
    engine.backend.outcomes["a"] = TimeoutError()
    result = await engine.command(dict(requestId="s", device=target, values={"brightness": 30}))
    assert result[target] == "unconfirmed" and len(engine.backend.calls) == 3


async def test_room_adjustment_only_lit_clamped_and_mixed_capabilities(engine):
    a, b, c = [add(engine, k) for k in "abc"]
    engine.backend.catalogue["a"].update(
        controls=["power", "brightness", "kelvin"], bounds=[3000, 6500]
    )
    engine.backend.catalogue["b"].update(state="off")
    result = await engine.command(
        dict(room="Study", values={"kelvin": 2400, "brightness": 25}, requestId="1")
    )
    assert result == {a: "confirmed", b: "skipped", c: "confirmed"}
    assert engine.backend.calls == [
        ("a", {"kelvin": 3000, "brightness": 25}),
        ("c", {"brightness": 25}),
    ]


async def test_tv_wakes_only_on_explicit_request(engine):
    engine.backend.catalogue["a"].update(
        state="off", domain="media_player", controls=["volume", "power"], wake=True
    )
    tv = add(engine, "a")
    await run(engine, rule(engine, action(tv, volume=10)))
    assert not engine.backend.calls
    with pytest.raises(Invalid):
        await engine.command(dict(room="Study", values={"power": True}, requestId="room"))
    engine.backend.catalogue["a"]["state"] = "unavailable"
    await run(engine, rule(engine, action(tv)))
    assert engine.backend.calls == [("a", {"power": True})]


@pytest.mark.parametrize(
    "outcome,continues",
    [(Invalid("denied"), False), (TimeoutError(), True), (ConnectionError(), True), ("sent", True)],
)
async def test_rejection_stops_timeout_or_sent_continues(engine, outcome, continues):
    a, b, c = [add(engine, k) for k in "abc"]
    engine.backend.catalogue["a"]["state"] = "unavailable"
    engine.backend.outcomes["b"] = outcome
    await run(engine, rule(engine, action(a, b, c)))
    assert [key for key, _ in engine.backend.calls] == (["b", "c"] if continues else ["b"])


async def test_unknown_condition_skips_both_branches(engine):
    a, b = add(engine, "a"), add(engine, "b")
    engine.backend.catalogue["a"]["state"] = "unknown"
    test = {"op": "not", "parts": [{"device": a, "state": "on"}]}
    assert condition_met(test, engine.devices()) is None
    branch = {"op": "if", "condition": test, "then": [action(a)], "else": [action(b)]}
    await run(engine, rule(engine, branch, action(b, brightness=10)))
    assert engine.backend.calls == [("b", {"brightness": 10})]


@pytest.mark.parametrize("source", ["external", "newer", "manual"])
async def test_only_current_run_yields_for_overridden_device(engine, source):
    a, b = add(engine, "a"), add(engine, "b")
    old = rule(engine, action(b, a, brightness=30))
    new = rule(engine, action(a, brightness=70))
    gate = engine._locks[b]
    async with gate:
        engine.run(old)
        task = engine.active[old]
        await asyncio.sleep(0)
        assert engine.run(old) == "ignored"
        if source == "external":
            engine.external("a", "on", "on", True)
        elif source == "newer":
            await run(engine, new)
        else:
            await engine.command(dict(requestId="outside", device=a, values={"brightness": 70}))
    await task
    assert ("a", {"brightness": 30}) not in engine.backend.calls
    assert ("b", {"brightness": 30}) in engine.backend.calls
    await run(engine, old)
    assert engine.backend.calls[-1] == ("a", {"brightness": 30})


async def test_clock_does_not_replay_and_reconnect_is_not_a_trigger(engine):
    a = add(engine, "a")
    scheduled = rule(engine, action(a), trigger={"kind": "time", "at": "07:30"})
    edge = rule(engine, action(a), trigger={"kind": "state", "device": a, "state": "on"})
    engine.tick(datetime(2026, 4, 10, 7, 31))
    engine.external("a", "unavailable", "on", False)
    assert not engine.active
    engine.tick(datetime(2026, 4, 11, 7, 30))
    await engine.active[scheduled]
    engine.external("a", "off", "on", True)
    await engine.active[edge]
    assert len(engine.backend.calls) == 2


async def test_cancel_and_restart_does_not_drop_new_run(engine):
    key = rule(engine, {"op": "delay", "seconds": 60})
    engine.run(key)
    first = engine.active[key]
    await asyncio.sleep(0)
    engine.cancel(key)
    engine.run(key)
    second = engine.active[key]
    await asyncio.gather(first, return_exceptions=True)
    assert engine.active[key] is second
    await engine.shutdown()
    assert not engine.active


async def test_scene_is_idempotent_and_leaves_unlisted_and_matching_devices_alone(engine):
    engine.backend.catalogue = {
        "mon": endpoint(
            "mon", state="on", domain="switch", controls=["power"], current={"power": True}
        ),
        "usb": endpoint(
            "usb", state="off", domain="switch", controls=["power"], current={"power": False}
        ),
        "lamp": endpoint(
            "lamp",
            state="on",
            domain="light",
            controls=["power", "brightness", "kelvin"],
            bounds=[2000, 6500],
            current={"power": True, "brightness": 60, "kelvin": 4000},
        ),
        "tube": endpoint(
            "tube",
            state="on",
            domain="light",
            controls=["power", "brightness"],
            current={"power": True, "brightness": 100},
        ),
        "tv": endpoint(
            "tv",
            state="off",
            domain="media_player",
            controls=["power", "source", "volume"],
            sources=["TV", "HDMI"],
            wake=True,
            canOff=True,
            current={"power": False},
        ),
    }
    mon = add(engine, "mon")
    usb = add(engine, "usb")
    lamp = add(engine, "lamp")
    tube = add(engine, "tube")
    tv = add(engine, "tv")

    desk = edit(
        engine,
        "save",
        kind="scene",
        name="Desk",
        icon="monitor",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[action(mon, power=True), action(usb, power=True), action(lamp, power=True)],
    )["id"]

    await run(engine, desk)
    # Monitor & lamp were already ON; tube & TV are unlisted -> only USB switch turns on!
    assert engine.backend.calls == [("usb", {"power": True})]
    unchanged = {h["target"] for h in engine.history if h["status"] == "unchanged"}
    assert unchanged == {"mon", "lamp"}

    engine.backend.calls.clear()
    engine.backend.catalogue["usb"].update(state="on", current={"power": True})

    watch_tv = edit(
        engine,
        "save",
        kind="scene",
        name="Watch TV",
        icon="tv",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[
            action(tube, power=False),
            action(tv, power=True),
            action(lamp, power=True, brightness=1),
        ],
    )["id"]

    await run(engine, watch_tv)
    assert dict(engine.backend.calls) == {
        "tube": {"power": False},
        "tv": {"power": True},
        "lamp": {"brightness": 1},
    }
    assert "mon" not in dict(engine.backend.calls) and "usb" not in dict(engine.backend.calls)

    # Once devices reflect the target state, tapping Watch TV again sends zero commands.
    engine.backend.calls.clear()
    engine.backend.catalogue["tube"].update(state="off", current={"power": False})
    engine.backend.catalogue["tv"].update(state="on", current={"power": True})
    engine.backend.catalogue["lamp"].update(
        state="on", current={"power": True, "brightness": 1, "kelvin": 4000}
    )

    await run(engine, watch_tv)
    assert engine.backend.calls == []

    # When table lamp starts OFF, Watch TV turns it on directly at 1% in a single call.
    engine.backend.catalogue["lamp"].update(state="off", current={"power": False})
    await run(engine, watch_tv)
    assert engine.backend.calls == [("lamp", {"power": True, "brightness": 1})]


async def test_scene_runs_in_parallel_and_continues_past_failures():
    gate = asyncio.Event()
    lamp_done = asyncio.Event()

    class SlowTvBackend(Fake):
        def __init__(self):
            super().__init__()
            self.catalogue = {
                "tv": endpoint(
                    "tv",
                    state="off",
                    domain="media_player",
                    controls=["power"],
                    wake=True,
                    current={"power": False},
                ),
                "bad": endpoint(
                    "bad", state="off", domain="light", controls=["power"], current={"power": False}
                ),
                "lamp": endpoint(
                    "lamp",
                    state="off",
                    domain="light",
                    controls=["power", "brightness"],
                    current={"power": False},
                ),
            }

        async def send(self, route, data):
            key = route["id"]
            self.calls.append((key, data))
            if key == "tv":
                await gate.wait()
                return "confirmed"
            if key == "bad":
                raise Invalid("rejected")
            lamp_done.set()
            return "confirmed"

    e = Engine(SlowTvBackend(), deepcopy(SETTINGS), lambda: None)
    tv = add(e, "tv")
    bad = add(e, "bad")
    lamp = add(e, "lamp")
    scene = rule(
        e,
        action(tv, power=True),
        action(bad, power=True),
        action(lamp, power=True, brightness=1),
        kind="scene",
        name="Movie",
    )

    assert e.run(scene) == "started"
    # Fast lamp completes immediately even though TV wake is blocked and 'bad' rejected!
    await asyncio.wait_for(lamp_done.wait(), timeout=1.0)
    assert ("lamp", {"power": True, "brightness": 1}) in e.backend.calls
    gate.set()
    await e.active[scene]
    assert ("tv", {"power": True}) in e.backend.calls


async def test_scene_wakes_tv_before_applying_source_and_volume():
    class WakeTvBackend(Fake):
        def __init__(self):
            super().__init__()
            self.catalogue = {
                "tv": endpoint(
                    "tv",
                    state="off",
                    domain="media_player",
                    controls=["power", "source", "volume"],
                    sources=["TV", "HDMI"],
                    wake=True,
                    current={"power": False},
                )
            }

        async def send(self, route, data):
            self.calls.append((route["id"], data))
            if data == {"power": True}:
                self.catalogue["tv"].update(
                    state="on", current={"power": True, "source": "TV", "volume": 10}
                )
            return "confirmed"

    e = Engine(WakeTvBackend(), deepcopy(SETTINGS), lambda: None)
    tv = add(e, "tv")
    scene = rule(e, action(tv, power=True, source="HDMI", volume=18), kind="scene", name="Cinema")
    await run(e, scene)
    assert e.backend.calls == [("tv", {"power": True}), ("tv", {"source": "HDMI", "volume": 18})]


def test_layout_validation_persistence_and_cleanup(engine):
    a = add(engine, "a")
    b = add(engine, "b")
    sc = edit(
        engine,
        "save",
        kind="scene",
        name="Desk",
        icon="monitor",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[action(a, power=True)],
    )["id"]

    edit(
        engine,
        "layout",
        layout=[
            {"kind": "scene", "id": sc, "size": "2x1"},
            {"kind": "device", "id": a, "size": "1x2"},
            {"kind": "device", "id": b, "size": "1x1", "hidden": True},
        ],
    )
    assert engine.config["layout"] == [
        {"kind": "scene", "id": sc, "size": "2x1"},
        {"kind": "device", "id": a, "size": "1x2"},
        {"kind": "device", "id": b, "size": "1x1", "hidden": True},
    ]

    with pytest.raises(Invalid, match="Invalid tile size"):
        edit(engine, "layout", layout=[{"kind": "device", "id": a, "size": "3x3"}])
    with pytest.raises(Invalid, match="Duplicate"):
        edit(
            engine,
            "layout",
            layout=[
                {"kind": "device", "id": a, "size": "1x1"},
                {"kind": "device", "id": a, "size": "2x1"},
            ],
        )
    with pytest.raises(Invalid, match="Unknown device"):
        edit(engine, "layout", layout=[{"kind": "device", "id": "missing", "size": "1x1"}])
    with pytest.raises(Invalid, match="Invalid scene icon"):
        edit(
            engine,
            "save",
            kind="scene",
            name="Bad",
            icon="rocket",
            enabled=True,
            trigger={"kind": "manual"},
            steps=[action(a, power=True)],
        )

    # New device appends automatically to customized layout; showOnHome toggles scene visibility.
    c = add(engine, "c")
    assert engine.config["layout"][-1] == {"kind": "device", "id": c, "size": "1x2"}
    edit(
        engine,
        "save",
        id=sc,
        kind="scene",
        name="Desk",
        icon="monitor",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[action(a, power=True)],
        showOnHome=False,
    )
    assert next(x for x in engine.config["layout"] if x["id"] == sc)["hidden"] is True

    # Deleting scene and removing device cleans them out of layout.
    edit(engine, "delete", id=sc)
    edit(engine, "remove", id=b, confirm=True)
    assert [x["id"] for x in engine.config["layout"]] == [a, c]


def test_routine_icons_layout_show_on_home_and_delete_pruning(engine):
    a = add(engine, "a")
    manual_id = edit(
        engine,
        "save",
        kind="routine",
        name="Good night",
        icon="moon",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[action(a, power=False)],
        showOnHome=True,
    )["id"]
    assert engine.config["routines"][manual_id]["icon"] == "moon"
    assert engine.config["layout"] == []

    # Opt-in scheduled routine persists visibly in layout even when layout started empty.
    sched_id = edit(
        engine,
        "save",
        kind="routine",
        name="Wind down",
        icon="clock",
        enabled=True,
        trigger={"kind": "time", "at": "23:00"},
        steps=[action(a, brightness=10)],
        showOnHome=True,
    )["id"]
    assert {"kind": "routine", "id": sched_id, "size": "1x1"} in engine.config["layout"]

    # New non-manual routine added onto a customized layout defaults to hidden.
    auto_hidden_id = edit(
        engine,
        "save",
        kind="routine",
        name="Morning auto",
        icon="zap",
        enabled=True,
        trigger={"kind": "time", "at": "07:00"},
        steps=[action(a, power=True)],
    )["id"]
    assert {
        "kind": "routine",
        "id": auto_hidden_id,
        "size": "1x1",
        "hidden": True,
    } in engine.config["layout"]

    # Layout validation accepts kind="routine" and rejects mismatched kind/id or invalid icon.
    edit(
        engine,
        "layout",
        layout=[
            {"kind": "routine", "id": manual_id, "size": "1x1"},
            {"kind": "routine", "id": sched_id, "size": "1x1"},
            {"kind": "device", "id": a, "size": "1x2"},
        ],
    )
    with pytest.raises(Invalid, match="Unknown scene in layout"):
        edit(engine, "layout", layout=[{"kind": "scene", "id": manual_id, "size": "1x1"}])
    with pytest.raises(Invalid, match="Invalid automation icon"):
        edit(
            engine,
            "save",
            kind="routine",
            name="Bad icon",
            icon="rocket",
            enabled=True,
            trigger={"kind": "manual"},
            steps=[action(a, power=False)],
        )

    # Toggling showOnHome on an existing routine updates its hidden flag.
    edit(
        engine,
        "save",
        id=manual_id,
        kind="routine",
        name="Good night",
        icon="moon",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[action(a, power=False)],
        showOnHome=False,
    )
    assert next(x for x in engine.config["layout"] if x["id"] == manual_id)["hidden"] is True

    # Deleting pinned routines prunes them from layout so layout stays valid.
    edit(engine, "delete", id=manual_id)
    edit(engine, "delete", id=sched_id)
    assert engine.config["layout"] == [{"kind": "device", "id": a, "size": "1x2"}]
    # Subsequent layout save succeeds with zero dangling entries.
    edit(engine, "layout", layout=engine.config["layout"])


async def test_time_windowed_scene_selects_active_schedule_and_handles_removal():
    current_time = [datetime(2026, 12, 27, 8, 30)]
    backend = Fake()
    backend.catalogue = {
        "mon": endpoint(
            "mon", state="off", domain="switch", controls=["power"], current={"power": False}
        ),
        "usb": endpoint(
            "usb", state="off", domain="switch", controls=["power"], current={"power": False}
        ),
        "lamp": endpoint(
            "lamp",
            state="off",
            domain="light",
            controls=["power", "brightness"],
            current={"power": False},
        ),
    }
    e = Engine(backend, deepcopy(SETTINGS), lambda: None, now=lambda: current_time[0])
    mon = add(e, "mon")
    usb = add(e, "usb")
    lamp = add(e, "lamp")

    desk = edit(
        e,
        "save",
        kind="scene",
        name="Desk",
        icon="monitor",
        enabled=True,
        trigger={"kind": "manual"},
        steps=[action(mon, power=True), action(usb, power=True), action(lamp, power=True)],
        windows=[
            {
                "id": "morning",
                "name": "Morning",
                "start": "06:00",
                "end": "12:00",
                "steps": [action(mon, power=True)],
            },
            {
                "id": "afternoon",
                "name": "Afternoon",
                "start": "12:00",
                "end": "23:00",
                "steps": [
                    action(mon, power=True),
                    action(usb, power=True),
                    action(lamp, power=True),
                ],
            },
            {
                "id": "night",
                "name": "Late Night",
                "start": "23:00",
                "end": "06:00",
                "steps": [action(mon, power=True), action(lamp, power=True, brightness=20)],
            },
        ],
    )["id"]

    # 08:30 -> Morning window: ONLY monitor turns on; USB and lamp untouched.
    await run(e, desk)
    assert backend.calls == [("mon", {"power": True})]
    assert any(h["label"] == "Desk (Morning)" for h in e.history)

    # 14:15 -> Afternoon window: monitor (already ON -> skipped!), USB + lamp turn on.
    backend.calls.clear()
    backend.catalogue["mon"].update(state="on", current={"power": True})
    current_time[0] = datetime(2026, 12, 27, 14, 15)
    await run(e, desk)
    assert dict(backend.calls) == {"usb": {"power": True}, "lamp": {"power": True}}

    # 01:30 -> Late Night overnight wrap window (23:00 -> 06:00): monitor + lamp @ 20%.
    backend.calls.clear()
    backend.catalogue["mon"].update(state="off", current={"power": False})
    backend.catalogue["lamp"].update(state="off", current={"power": False})
    current_time[0] = datetime(2026, 12, 28, 1, 30)
    await run(e, desk)
    assert dict(backend.calls) == {
        "mon": {"power": True},
        "lamp": {"power": True, "brightness": 20},
    }

    # Invalid equal start/end rejected.
    with pytest.raises(Invalid, match="distinct start and end"):
        edit(
            e,
            "save",
            kind="scene",
            name="Bad",
            enabled=True,
            trigger={"kind": "manual"},
            steps=[action(mon, power=True)],
            windows=[
                {
                    "id": "x",
                    "name": "Zero",
                    "start": "09:00",
                    "end": "09:00",
                    "steps": [action(mon)],
                }
            ],
        )

    # Removing the sole device of the Morning window pauses the scene for review.
    edit(e, "remove", id=mon, confirm=True)
    assert e.config["routines"][desk]["enabled"] is False
    assert e.config["routines"][desk]["issues"] == "Review removed device"
