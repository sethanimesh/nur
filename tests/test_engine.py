"""Behavioural tests use a fake transport. No physical devices are contacted."""

import asyncio
from copy import deepcopy
from datetime import datetime

import pytest

from custom_components.nur.engine import Engine, condition_met
from custom_components.nur.model import SETTINGS, Invalid, update, values


def endpoint(key, state="on", domain="light", **kwargs):
    return dict(
        id=key, domain=domain, current={}, state=state, controls=["power", "brightness"], **kwargs
    )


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
