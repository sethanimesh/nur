from types import SimpleNamespace

import pytest
from homeassistant.components.media_player.const import MediaPlayerEntityFeature as Feature
from homeassistant.core import State

from custom_components.nur.adapter import calls, describe, matches
from custom_components.nur.model import Invalid


def test_tunable_white_does_not_offer_rgb_even_when_ha_converts_it():
    lamp = State(
        "light.white",
        "on",
        {
            "supported_color_modes": ["color_temp"],
            "brightness": 227,
            "min_color_temp_kelvin": 3000,
            "max_color_temp_kelvin": 6500,
            "rgb_color": [255, 230, 221],
            "effect": "Cool white",
            "effect_list": ["Cool white"],
        },
    )
    route = describe(lamp, SimpleNamespace(id="bulb", platform="wiz"))
    assert route["controls"] == ["power", "brightness", "kelvin", "effect"]
    assert route["bounds"] == [3000, 6500]
    assert route["current"] == {"power": True, "brightness": 89, "effect": "Cool white"}
    assert list(calls(route, {"kelvin": 3500, "brightness": 70})) == [
        ("light", "turn_on", {"color_temp_kelvin": 3500, "brightness_pct": 70})
    ]


def test_samsung_remote_keys_and_source_selection_use_different_services():
    features = Feature.TURN_OFF | Feature.SELECT_SOURCE | Feature.VOLUME_SET | Feature.PLAY
    tv = State(
        "media_player.samsung",
        "on",
        {
            "supported_features": int(features),
            "source": "HDMI 1",
            "volume_level": 0.11,
            "source_list": ["HDMI 1", "HDMI 2"],
        },
    )
    route = describe(tv, SimpleNamespace(id="tv", platform="samsungtv"), "remote.tv")
    assert route["current"]["volume"] == 11
    assert not route["wake"] and route["canOff"]
    assert list(calls(route, {"key": "KEY_HOME"})) == [
        ("remote", "send_command", {"command": ["KEY_HOME"]})
    ]
    assert list(calls(route, {"source": "HDMI 2"})) == [
        ("media_player", "select_source", {"source": "HDMI 2"})
    ]
    assert list(calls(route, {"volume": 15})) == [
        ("media_player", "volume_set", {"volume_level": 0.15})
    ]
    with pytest.raises(Invalid):
        list(calls(route, {"power": True}))


def test_no_confirmation_from_missing_or_mismatched_feedback():
    assert matches({"brightness": 64}, {"brightness": 65})
    assert not matches({"power": True}, {"source": "HDMI 2"})
    assert not matches({"brightness": 28}, {"brightness": 70})


@pytest.mark.parametrize("port", ["socket_1", "socket_2", "socket_3", "usb"])
def test_strip_outlet_power_only(port):
    route = describe(State(f"switch.{port}", "off"), SimpleNamespace(id=port, platform="mqtt"))
    assert route["controls"] == ["power"]
    assert route["current"] == {"power": False}
    assert list(calls(route, {"power": True})) == [("switch", "turn_on", {})]
    assert list(calls(route, {"power": False})) == [("switch", "turn_off", {})]
    with pytest.raises(Invalid):
        list(calls(route, {"brightness": 50}))
