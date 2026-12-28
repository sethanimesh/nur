"""Repeat this host's live, paired HomeKit advertisements on multicast-filtering Wi-Fi.

Only the link-layer destination changes. Apple still receives ordinary multicast
DNS, and connects directly to Home Assistant for all status and control.
"""

import argparse
import ctypes
import fcntl
import json
import os
import re
import socket
import struct
import sys
from dataclasses import dataclass
from ipaddress import IPv4Address, IPv4Interface, IPv4Network
from pathlib import Path
from time import sleep

from zeroconf import DNSIncoming, DNSOutgoing, DNSQuestion, ServiceInfo
from zeroconf.const import (
    _CLASS_IN,
    _FLAGS_AA,
    _FLAGS_QR_RESPONSE,
    _MDNS_ADDR,
    _MDNS_PORT,
    _TYPE_A,
    _TYPE_PTR,
    _TYPE_SRV,
    _TYPE_TXT,
)

HAP = "_hap._tcp.local."
GROUP = IPv4Address(_MDNS_ADDR).packed
LAN_RANGES = tuple(IPv4Network(cidr) for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


@dataclass(frozen=True)
class Settings:
    interface: str
    address: IPv4Interface
    services: dict[str, int]
    receivers: frozenset[bytes]

    @classmethod
    def load(cls, data: dict) -> Settings:
        interface = data["interface"]
        address = IPv4Interface(data["address"])
        if not re.fullmatch(r"[a-zA-Z0-9_.-]{1,15}", interface) or not any(
            address.network.subnet_of(net) for net in LAN_RANGES
        ):
            raise ValueError("Supply the Wi-Fi interface and its private IPv4 address with prefix")
        services = data["services"]
        if (
            not 1 <= len(services) <= 16
            or any(
                not name.endswith("." + HAP)
                or not 1 <= len(name.removesuffix("." + HAP).encode()) <= 63
                or type(port) is not int
                or not 1024 <= port <= 65535
                for name, port in services.items()
            )
            or len(set(services.values())) != len(services)
        ):
            raise ValueError("Specify exact HomeKit service names and unique ports")
        receivers = frozenset(bytes.fromhex(mac.replace(":", "")) for mac in data["receivers"])
        if not 1 <= len(receivers) <= 16 or any(
            len(mac) != 6 or not any(mac) or mac[0] & 1 for mac in receivers
        ):
            raise ValueError("Only individual Wi-Fi client addresses are allowed")
        return cls(interface, address, services, receivers)


def neighbors(settings: Settings, arp: str) -> set[bytes]:
    """Use only approved clients already known on this interface, never scan the LAN."""
    found = set()
    for row in arp.splitlines()[1:]:
        ip, _, flags, mac, _, interface = row.split()
        if interface != settings.interface or not int(flags, 16) & 2:
            continue
        peer = bytes.fromhex(mac.replace(":", ""))
        if peer in settings.receivers and IPv4Address(ip) in settings.address.network:
            found.add(peer)
    return found


def lookup(settings: Settings) -> DNSIncoming:
    """Use an ephemeral source port so we never compete for HA's UDP 5353 replies."""
    ip = str(settings.address.ip)
    query = DNSOutgoing(0, multicast=False, id_=1)
    query.add_question(DNSQuestion(HAP, _TYPE_PTR, _CLASS_IN))
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
        client.settimeout(2)
        # Linux SIOCGIFADDR. Fail closed after a network, address or adapter change.
        request = struct.pack("256s", settings.interface.encode())
        if fcntl.ioctl(client, 0x8915, request)[20:24] != settings.address.ip.packed:
            raise ValueError("Home Assistant is no longer on the configured interface")
        client.bind((ip, 0))
        client.connect((ip, _MDNS_PORT))
        client.send(query.packets()[0])
        return DNSIncoming(client.recv(9000))


def announcement(settings: Settings, response: DNSIncoming) -> tuple[bytes, list[int]]:
    """Select complete local PTR/SRV/TXT/A sets and preserve the current configuration number."""
    if not (response.valid and response.is_response() and response.id == 1) or response.truncated:
        raise ValueError("Incomplete local discovery response")
    records = [r for r in response.answers() if r.ttl > 0 and r.class_ == _CLASS_IN]
    ports = []
    selected = []
    for name, port in settings.services.items():
        ptr = [r for r in records if r.type == _TYPE_PTR and r.name == HAP and r.alias == name]
        srv = [r for r in records if r.type == _TYPE_SRV and r.name == name]
        txt = [r for r in records if r.type == _TYPE_TXT and r.name == name]
        if not (len(ptr) == len(srv) == len(txt) == 1) or srv[0].port != port:
            continue
        addresses = [r for r in records if r.type == _TYPE_A and r.name == srv[0].server]
        if len(addresses) != 1 or addresses[0].address != settings.address.ip.packed:
            continue
        properties = ServiceInfo(HAP, name, properties=txt[0].text).properties
        if properties.get(b"sf") != b"0" or not properties.get(b"id") or not properties.get(b"c#"):
            continue
        ports.append(port)
        selected.extend([ptr[0], srv[0], txt[0], addresses[0]])
    if not ports:
        raise ValueError("No matching paired HomeKit services on this host")
    out = DNSOutgoing(_FLAGS_QR_RESPONSE | _FLAGS_AA)
    for record in dict.fromkeys(selected):
        # A legacy unicast reply lacks the multicast cache-flush bit on unique records.
        record.unique = record.type != _TYPE_PTR
        out.add_answer_at_time(record, 0)
    (payload,) = out.packets()
    if len(payload) > 1400:
        raise ValueError("HomeKit announcement is too large for one datagram")
    return payload, ports


def checksum(data: bytes) -> int:
    """Internet checksum for the IPv4 and UDP headers."""
    total = sum(x for (x,) in struct.iter_unpack("!H", data + bytes(len(data) % 2)))
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return total ^ 0xFFFF


def mdns_packet(ip: IPv4Address, payload: bytes) -> bytes:
    """Keep the mDNS group, source address, standard ports and link-local TTL."""
    length = 8 + len(payload)
    pseudo = ip.packed + GROUP + struct.pack("!HH", socket.IPPROTO_UDP, length)
    udp = struct.pack("!HHH", _MDNS_PORT, _MDNS_PORT, length)
    udp += struct.pack("!H", checksum(pseudo + udp + bytes(2) + payload) or 0xFFFF)
    header = struct.pack("!BBHHHBB", 0x45, 0, 20 + length, 0, 0x4000, 255, socket.IPPROTO_UDP)
    addresses = ip.packed + GROUP
    header += struct.pack("!H", checksum(header + bytes(2) + addresses))
    return header + addresses + udp + payload


def drop_capabilities() -> None:
    """Linux capability ABI v3. Clear permitted, effective and inheritable sets."""
    libc = ctypes.CDLL(None, use_errno=True)
    header = (ctypes.c_uint32 * 2)(0x20080522, 0)
    capabilities = (ctypes.c_uint32 * 6)()
    if libc.capset(header, capabilities) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def repeat(settings: Settings, output: socket.socket | None) -> None:
    payload, ports = announcement(settings, lookup(settings))
    peers = neighbors(settings, Path("/proc/net/arp").read_text())
    if output is not None:
        packet = mdns_packet(settings.address.ip, payload)
        for mac in peers:
            output.sendto(packet, (settings.interface, 0x0800, 0, 0, mac))
    print("Live HomeKit ports", ports, "eligible clients", len(peers), flush=True)
    # Still deliver every valid service above, but flag a partial outage in --check and syslog.
    if len(ports) != len(settings.services):
        raise ValueError("A configured HomeKit service is missing, unpaired or incomplete")


def refresh_twice(settings: Settings, output: socket.socket) -> None:
    # A missed local DNS reply at the start of the minute must not cancel the next refresh.
    try:
        repeat(settings, output)
    except OSError, ValueError:
        pass
    sleep(30)
    repeat(settings, output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--send", action="store_true", help="Send two updates 30 seconds apart")
    args = parser.parse_args()
    if not args.send:
        repeat(Settings.load(json.load(sys.stdin)), None)
        return
    # Protocol zero disables packet reception. Drop NET_RAW before parsing
    # settings or handling DNS. Never grant it to the Home Assistant container.
    with socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, 0) as output:
        drop_capabilities()
        settings = Settings.load(json.load(sys.stdin))
        refresh_twice(settings, output)


if __name__ == "__main__":
    main()
