import pytest

from custom_components.nur.model import Invalid
from custom_components.nur.pairing import local_device

ADAPTERS = [
    {"enabled": True, "ipv4": [{"address": "192.168.50.20", "network_prefix": 24}]},
    {"enabled": False, "ipv4": [{"address": "10.10.1.20", "network_prefix": 24}]},
]


@pytest.mark.parametrize(
    "value",
    [
        "http://host",
        "127.0.0.1",
        "localhost",
        "192.168.50.0",
        "192.168.50.255",
        "10.10.1.40",
        "192.168.50.20",
        "192.168.50.31:8123",
        "::1",
    ],
)
def test_only_local_devices(value):
    with pytest.raises(Invalid):
        local_device(value, ADAPTERS)


def test_local_device():
    assert local_device("192.168.50.30", ADAPTERS) == "192.168.50.30"
