import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import yaml
from jinja2 import Environment

from custom_components.nur.samsung import SamsungAudio, is_local_endpoint
from tools.samsung_wake import render


@pytest.mark.parametrize(
    "url",
    [
        "http://home.local/dmr",
        "http://192.168.0.1@192.168.0.50/dmr",
        "http://192.168.0.51/dmr",
        "http://127.0.0.1/dmr",
        "https://example.org/dmr",
    ],
)
def test_renderer_must_be_the_paired_host(url):
    assert not is_local_endpoint("192.168.0.50", url)


async def test_reads_only_while_on_and_clears_cache(monkeypatch):
    state = SimpleNamespace(state="on")
    audio = SamsungAudio(SimpleNamespace(states=SimpleNamespace(get=lambda _: state)))
    read = AsyncMock(side_effect=[{"CurrentVolume": 20}, {"CurrentMute": False}, TimeoutError()])
    renderer = AsyncMock(
        return_value=SimpleNamespace(action=lambda _: SimpleNamespace(async_call=read))
    )
    monkeypatch.setattr(audio, "_renderer", renderer)
    config = SimpleNamespace(
        domain="samsungtv",
        data={
            "host": "192.168.0.50",
            "ssdp_rendering_control_location": "http://192.168.0.50:9197/dmr",
        },
    )
    assert await audio.refresh("tv", config, "media_player.tv") == {"volume": 20, "mute": False}
    assert audio.read("tv") == {"volume": 20, "mute": False}
    assert await audio.refresh("tv", config, "media_player.tv") == {}
    assert audio.read("tv") == {}
    state.state = "off"
    await audio.refresh("tv", config, "media_player.tv")
    assert renderer.await_count == 2


def test_explicit_wake_is_conditional_on_identity_and_current_state(tmp_path):
    data = tmp_path / ".storage"
    data.mkdir()
    entities = [
        {
            "platform": "samsungtv",
            "config_entry_id": "a",
            "device_id": "b",
            "entity_id": d + ".screen",
        }
        for d in ("media_player", "remote")
    ]
    entries = [
        {
            "domain": "samsungtv",
            "entry_id": "a",
            "data": {"host": "192.168.0.50", "mac": "12:34:56:78:9A:BC", "model": "MODEL55"},
        }
    ]
    (data / "core.config_entries").write_text(json.dumps({"data": {"entries": entries}}))
    (data / "core.entity_registry").write_text(json.dumps({"data": {"entities": entities}}))
    output = render(
        Path("deployment/samsung-wake.yaml.template").read_text(),
        tmp_path,
        "media_player.screen",
        "192.168.0.0/24",
        "living_tv",
    )
    rule = yaml.safe_load(output)["automation"][0]
    delay = rule["actions"][0]["delay"]
    # A model whose entity name begins with a screen size must parse in HA.
    Environment().parse(delay.replace("media_player.screen", "media_player.55_inch"))
    options = rule["actions"][-1]["choose"]
    guard = Environment().from_string(options[0]["conditions"][0]["value_template"])

    def check(power="standby", model="MODEL55", mac="12:34:56:78:9a:bc", ha_state="off"):
        response = {
            "status": 200,
            "content": {"device": {"PowerState": power, "modelName": model, "wifiMac": mac}},
        }
        return guard.render(probe=response, is_state=lambda _, s: s == ha_state).strip() == "True"

    assert check()
    assert not check(power="on")
    assert not check(model="other")
    assert not check(mac="11:22:33:44:55:66")
    assert not check(ha_state="on")
    assert guard.render().strip() == "False"
    assert options[0]["sequence"][0]["data"]["command"] == "KEY_POWER"
    assert options[1]["sequence"][0]["action"] == "wake_on_lan.send_magic_packet"
