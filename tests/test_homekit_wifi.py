import struct
from ipaddress import IPv4Address
from unittest.mock import Mock

import pytest
from zeroconf import DNSIncoming, DNSOutgoing, ServiceInfo

from tools import homekit_wifi as wifi

ROOM = "Nur Main Room 123456._hap._tcp.local."
TV = "TV ABCDEF._hap._tcp.local."
IP = "192.168.50.20"
PEER = "02:00:00:00:01:02"
ARP = f"header\n192.168.50.9 0x1 0x2 {PEER} * wlan0\n"
CONFIG = {
    "interface": "wlan0",
    "address": IP + "/24",
    "receivers": [PEER],
    "services": {ROOM: 21063, TV: 21064},
}
SETTINGS = wifi.Settings.load(CONFIG)


def service(name=ROOM, port=21063, ip=IP, paired=True, revision="5"):
    info = ServiceInfo(
        wifi.HAP,
        name,
        port=port,
        server="nur-hap.local.",
        parsed_addresses=[ip],
        properties={"sf": "0" if paired else "1", "c#": revision, "id": "test"},
    )
    return [info.dns_pointer(), info.dns_service(), info.dns_text(), *info.dns_addresses()]


def reply(records, flags=0x8400, transaction=1):
    out = DNSOutgoing(flags, multicast=False, id_=transaction)
    for record in records:
        out.add_answer_at_time(record, 0)
    return DNSIncoming(out.packets()[0])


def test_shared_host_and_current_configuration_are_read_afresh():
    for version in ("5", "6"):
        records = service(revision=version) + service(TV, 21064)[:3]
        records += service("Other._hap._tcp.local.", 23000)[:3]
        payload, ports = wifi.announcement(SETTINGS, reply(records))
        assert ports == [21063, 21064]
        result = DNSIncoming(payload)
        assert result.valid and result.is_response() and result.id == 0
        answers = result.answers()
        assert len(answers) == 7
        assert {r.alias for r in answers if r.type == 12} == {ROOM, TV}
        assert all(r.unique == (r.type != 12) for r in answers)
        assert [r.address for r in answers if r.type == 1] == [IPv4Address(IP).packed]
        assert [r.text for r in answers if r.name == ROOM and r.type == 16] == [records[2].text]
        assert [r.ttl for r in answers if r.type == 33] == [120, 120]


def test_one_missing_bridge_does_not_hide_or_invent_another():
    _, ports = wifi.announcement(SETTINGS, reply(service(TV, 21064)))
    assert ports == [21064]
    records = service() + service(TV, 21064, paired=False)[:3]
    _, ports = wifi.announcement(SETTINGS, reply(records))
    assert ports == [21063]


@pytest.mark.parametrize(
    "data",
    [
        reply(service()[:3]),
        reply(service()[1:]),
        reply(service(ip="192.168.50.22")),
        reply(service(port=21064)),
        reply(service(paired=False)),
        reply(service(revision="")),
        reply(service(), flags=0x8600),
        reply(service(), transaction=2),
        reply(service() + [service(ip="192.168.50.21")[3]]),
    ],
)
def test_no_replay_of_incomplete_ambiguous_unpaired_or_foreign_records(data):
    with pytest.raises(ValueError):
        wifi.announcement(SETTINGS, data)


def test_goodbye_and_lookup_failure_do_not_refresh_stale_state(monkeypatch):
    records = service()
    records[1].ttl = 0
    with pytest.raises(ValueError):
        wifi.announcement(SETTINGS, reply(records))
    sender = Mock()
    monkeypatch.setattr(wifi, "lookup", Mock(side_effect=TimeoutError))
    with pytest.raises(TimeoutError):
        wifi.repeat(SETTINGS, sender)
    sender.sendto.assert_not_called()


def test_refresh_retries_a_transient_lookup_without_sending_stale_data(monkeypatch):
    current = reply(service(revision="8") + service(TV, 21064)[:3])
    lookup = Mock(side_effect=[TimeoutError(), current])
    delay = Mock()
    sender = Mock()
    peer = bytes.fromhex(PEER.replace(":", ""))
    monkeypatch.setattr(wifi, "lookup", lookup)
    monkeypatch.setattr(wifi, "sleep", delay)
    monkeypatch.setattr(wifi, "Path", Mock(return_value=Mock(read_text=lambda: ARP)))
    wifi.refresh_twice(SETTINGS, sender)
    delay.assert_called_once_with(30)
    assert lookup.call_count == 2
    sender.sendto.assert_called_once()
    packet, target = sender.sendto.call_args.args
    assert target == ("wlan0", 0x0800, 0, 0, peer)
    assert {r.port for r in DNSIncoming(packet[28:]).answers() if r.type == 33} == {21063, 21064}


def test_persistent_lookup_failure_is_reported_without_any_announcement(monkeypatch):
    lookup = Mock(side_effect=TimeoutError)
    sender = Mock()
    monkeypatch.setattr(wifi, "lookup", lookup)
    monkeypatch.setattr(wifi, "sleep", Mock())
    with pytest.raises(TimeoutError):
        wifi.refresh_twice(SETTINGS, sender)
    assert lookup.call_count == 2
    sender.sendto.assert_not_called()


@pytest.mark.parametrize("send", [False, True])
def test_partial_outage_is_visible_and_only_the_working_bridge_is_sent(monkeypatch, send):
    monkeypatch.setattr(wifi, "lookup", lambda _: reply(service()))
    monkeypatch.setattr(wifi, "Path", Mock(return_value=Mock(read_text=lambda: ARP)))
    sender = Mock()
    with pytest.raises(ValueError, match="missing"):
        wifi.repeat(SETTINGS, sender if send else None)
    if send:
        sender.sendto.assert_called_once()
        packet, _ = sender.sendto.call_args.args
        assert {r.port for r in DNSIncoming(packet[28:]).answers() if r.type == 33} == {21063}
    else:
        sender.sendto.assert_not_called()


@pytest.mark.parametrize(
    "change",
    [
        {"address": "8.8.8.8/24"},
        {"address": "127.0.0.1/8"},
        {"address": "192.168.50.20/0"},
        {"interface": "wlan0/other"},
        {"services": {}},
        {"services": {ROOM: 80}},
        {"services": {ROOM: 21063, TV: 21063}},
        {"services": {"_other._tcp.local.": 21063}},
        {"receivers": []},
        {"receivers": ["00:00:00:00:00:00"]},
        {"receivers": ["ff:ff:ff:ff:ff:ff"]},
        {"receivers": ["01:00:5e:00:00:fb"]},
    ],
)
def test_never_enable_broad_or_unintended_delivery(change):
    with pytest.raises(ValueError):
        wifi.Settings.load(CONFIG | change)


def test_only_known_local_neighbors_on_the_home_interface():
    table = f"""IP address HW type Flags HW address Mask Device
192.168.50.5 0x1 0x2 {PEER} * eth0
192.168.50.6 0x1 0x2 02:00:00:00:01:03 * wlan0
192.168.50.7 0x1 0x0 {PEER} * wlan0
192.168.40.8 0x1 0x2 {PEER} * wlan0
"""
    assert wifi.neighbors(SETTINGS, table) == set()
    local = f"192.168.50.9 0x1 0x2 {PEER} * wlan0\n"
    assert wifi.neighbors(SETTINGS, table + local * 2) == {bytes.fromhex(PEER.replace(":", ""))}


@pytest.mark.parametrize("version", ["5", "12"])
def test_link_delivery_keeps_valid_multicast_dns_and_checksums(version):
    payload, _ = wifi.announcement(SETTINGS, reply(service(revision=version)))
    frame = wifi.mdns_packet(IPv4Address(IP), payload)
    assert frame[0] == 0x45
    assert int.from_bytes(frame[2:4], "big") == len(frame)
    assert frame[8:10] == bytes([255, 17])
    assert frame[12:16] == IPv4Address(IP).packed
    assert frame[16:20] == IPv4Address("224.0.0.251").packed
    assert struct.unpack("!HHH", frame[20:26]) == (5353, 5353, len(payload) + 8)
    assert frame[28:] == payload
    assert wifi.checksum(frame[:20]) == 0
    pseudo = frame[12:20] + struct.pack("!HH", 17, len(payload) + 8)
    assert wifi.checksum(pseudo + frame[20:]) == 0
