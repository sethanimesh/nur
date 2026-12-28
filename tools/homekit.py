"""Render a Home Assistant package for explicitly approved Apple Home exports."""

import argparse
import re
from ipaddress import IPv4Address
from pathlib import Path

import yaml


def package(ip: str, groups: list[dict]) -> dict:
    address = IPv4Address(ip)
    if not address.is_private or address.is_loopback or address.is_unspecified:
        raise ValueError("Use the private LAN address of the server")
    if not isinstance(groups, list) or not groups:
        raise ValueError("Never load an empty HomeKit bridge")
    used_names, used_ports, used_entities = set(), set(), set()
    config = []
    for group in groups:
        if set(group) - {"outlets"} != {"name", "port", "entities"}:
            raise ValueError("Supply name, port and entities for every bridge")
        name = group["name"].strip()
        port = group["port"]
        if not 3 <= len(name) <= 25 or name.casefold() in used_names:
            raise ValueError("Choose a unique bridge name of 3 to 25 characters")
        if type(port) is not int or not 1024 <= port < 65536 or port in used_ports:
            raise ValueError("Choose a unique nonprivileged TCP port")
        entities = group["entities"]
        if not isinstance(entities, list) or not 1 <= len(entities) <= 149:
            raise ValueError("Select between 1 and 149 entities")
        outlets = group.get("outlets", {})
        if not isinstance(outlets, dict) or any(
            key not in entities or not isinstance(value, str) or not value.strip()
            for key, value in outlets.items()
        ):
            raise ValueError("Supply names for selected outlets only")
        for entity in entities:
            if not isinstance(entity, str) or not re.fullmatch(
                r"(light|media_player|switch)\.[a-z0-9_]+", entity
            ):
                raise ValueError("Only selected lights, outlets and TVs are supported")
            if entity.startswith("switch.") != (entity in outlets):
                raise ValueError("Explicitly name each switch used as an outlet")
            if entity in used_entities:
                raise ValueError("An entity must appear in exactly one bridge")
            used_entities.add(entity)
        tv = any(e.startswith("media_player.") for e in entities)
        if tv and len(entities) != 1:
            raise ValueError("Each TV needs its own accessory")
        used_names.add(name.casefold())
        used_ports.add(port)
        config.append(
            {
                "name": name,
                "port": port,
                "mode": "accessory" if tv else "bridge",
                "ip_address": ip,
                "advertise_ip": [ip],
                "filter": {"include_entities": entities},
            }
        )
        if outlets:
            config[-1]["entity_config"] = {
                key: {"name": value.strip(), "type": "outlet"} for key, value in outlets.items()
            }
    return {"homekit": config}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--ip", required=True)
    args = parser.parse_args()
    print(
        yaml.safe_dump(
            package(args.ip, yaml.safe_load(args.manifest.read_text())), sort_keys=False
        ),
        end="",
    )


if __name__ == "__main__":
    main()
