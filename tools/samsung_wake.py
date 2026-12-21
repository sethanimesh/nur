"""Render a device-specific guard for a paired Samsung TV. No secrets are exported."""

import json
import re
from argparse import ArgumentParser
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
from string import Template


def render(template, config, media, subnet, slug):
    def registry(key):
        return json.loads((config / ".storage" / ("core." + key)).read_text())["data"]

    network = IPv4Network(subnet)
    if not network.is_private or network.is_loopback:
        raise ValueError("Use a private LAN")
    entries = registry("config_entries")["entries"]
    entities = [
        e
        for e in registry("entity_registry")["entities"]
        if e["platform"] == "samsungtv" and not e.get("disabled_by")
    ]
    (target,) = [e for e in entities if e["entity_id"] == media]
    (tv,) = [
        e
        for e in entries
        if e["domain"] == "samsungtv" and e["entry_id"] == target["config_entry_id"]
    ]
    (remote,) = [
        e["entity_id"]
        for e in entities
        if e["device_id"] == target["device_id"] and e["entity_id"].startswith("remote.")
    ]
    data = tv["data"]
    mac = data["mac"].lower().replace(":", "").replace("-", "")
    model = data["model"]
    if not re.fullmatch(r"[0-9a-f]{12}", mac) or not re.fullmatch(r"[A-Za-z0-9_-]+", model):
        raise ValueError("Invalid Samsung model or hardware address")
    if not re.fullmatch(r"[a-z0-9_]+", slug) or not re.fullmatch(
        r"[a-zA-Z0-9_-]+", target["device_id"]
    ):
        raise ValueError("Invalid device identifier")
    if not re.fullmatch(r"media_player\.[a-z0-9_]+", media) or not re.fullmatch(
        r"remote\.[a-z0-9_]+", remote
    ):
        raise ValueError("Invalid entities")
    ip = IPv4Address(data["host"])
    if ip not in network or ip in (network.network_address, network.broadcast_address):
        raise ValueError("TV must be on the selected network")
    return Template(template).substitute(
        slug=slug,
        media=media,
        remote=remote,
        device_id=target["device_id"],
        mac=mac,
        host=ip,
        model=model,
        broadcast=network.broadcast_address,
    )


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("template", type=Path)
    parser.add_argument("media")
    parser.add_argument("--subnet", required=True)
    parser.add_argument("--slug", required=True)
    args = parser.parse_args()
    print(
        render(args.template.read_text(), args.config, args.media, args.subnet, args.slug), end=""
    )
