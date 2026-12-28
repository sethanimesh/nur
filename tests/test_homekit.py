import pytest

from tools.homekit import package

ip = "192.168.50.20"
lamp = {"name": "Nur bedroom", "port": 21063, "entities": ["light.lamp"]}
tv = {"name": "Nur TV", "port": 21064, "entities": ["media_player.television"]}


def test_specific_entities_only():
    light, screen = package(ip, [lamp, tv])["homekit"]
    assert light["filter"] == {"include_entities": ["light.lamp"]}
    assert light["ip_address"] == ip and light["advertise_ip"] == [ip]
    assert light["mode"] == "bridge" and screen["mode"] == "accessory"


@pytest.mark.parametrize(
    "groups",
    [
        [],
        [dict(lamp, entities=[])],
        [dict(lamp, entities=["light.*"])],
        [lamp, dict(tv, port=21063)],
        [lamp, dict(tv, name="Nur bedroom")],
        [dict(tv, entities=["media_player.tv", "light.lamp"])],
        [lamp, dict(tv, entities=["light.lamp"])],
    ],
)
def test_never_export_duplicates_or_entire_home(groups):
    with pytest.raises(ValueError):
        package(ip, groups)


def test_outlets_stay_separate_on_existing_bridge():
    outlets = {f"switch.strip_{n.lower()}": f"Swayam {n}" for n in ("1", "2", "3", "USB")}
    room = dict(lamp, entities=["light.lamp", *outlets])
    with pytest.raises(ValueError):
        package(ip, [room])
    bridge, screen = package(ip, [dict(room, outlets=outlets), tv])["homekit"]
    assert bridge["filter"]["include_entities"] == room["entities"]
    assert bridge["entity_config"] == {
        key: {"type": "outlet", "name": name} for key, name in outlets.items()
    }
    assert "entity_config" not in screen
