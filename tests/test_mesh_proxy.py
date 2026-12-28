from unittest.mock import Mock

import pytest

from tools.check_mesh_proxy import (
    ADAPTER,
    CHAR,
    DATA_IN,
    DATA_OUT,
    DEVICE,
    PROXY,
    SERVICE,
    Beacon,
    connect,
    output_path,
)


def test_complete_and_segmented_beacon():
    assert Beacon().accept(bytes([1, 1]) + bytes(21))
    frame = Beacon()
    assert not frame.accept(bytes([0x41, 1]) + bytes(10))
    assert not frame.accept(bytes([0x81]) + bytes(5))
    assert frame.accept(bytes([0xC1]) + bytes(6))
    assert frame.notifications == 3


@pytest.mark.parametrize(
    "bad",
    [b"", bytes([1]), bytes([1, 2]) + bytes(21), bytes(23), bytes([1, 1]) + bytes(20)],
)
def test_bad_frame_cannot_complete_or_continue_an_old_message(bad):
    frame = Beacon()
    assert not frame.accept(bytes([0x41, 1]) + bytes(10))
    assert not frame.accept(bad)
    assert not frame.accept(bytes([0xC1]) + bytes(11))


def test_only_returns_notify_path_on_this_proxy():
    objects = {
        "svc": {SERVICE: {"Device": "light", "UUID": PROXY}},
        "in": {CHAR: {"Service": "svc", "UUID": DATA_IN, "Flags": ["write-without-response"]}},
        "out": {CHAR: {"Service": "svc", "UUID": DATA_OUT, "Flags": ["notify"]}},
    }
    assert output_path(objects, "light") == "out"
    with pytest.raises(RuntimeError):
        output_path(objects, "other")
    objects["out"][CHAR]["Service"] = "different-service"
    with pytest.raises(RuntimeError):
        output_path(objects, "light")


@pytest.mark.parametrize("busy", ["Paired", "Connected", "Bonded"])
def test_never_disturb_existing_connection(busy):
    adapter = Mock()
    device = Mock()
    interfaces = {ADAPTER: adapter, DEVICE: device}
    with (
        pytest.raises(RuntimeError, match="Leaving it alone"),
        connect(
            lambda _, key: interfaces[key],
            "adapter",
            "light",
            lambda: {"light": {DEVICE: {busy: True}}},
        ),
    ):
        pytest.fail("Unexpected link")
    adapter.StopDiscovery.assert_called_once()
    device.Connect.assert_not_called()
    device.Disconnect.assert_not_called()


@pytest.mark.parametrize("fail_discovery", [True, False])
def test_release_on_errors(fail_discovery):
    adapter = Mock()
    device = Mock()
    interfaces = {ADAPTER: adapter, DEVICE: device}
    info = {"UUIDs": [PROXY], "RSSI": -60}
    device.Connect.side_effect = lambda timeout: info.update(Connected=True, ServicesResolved=True)
    if fail_discovery:
        adapter.StopDiscovery.side_effect = RuntimeError("failure")
    with (
        pytest.raises(RuntimeError, match="failure"),
        connect(
            lambda _, key: interfaces[key], "adapter", "light", lambda: {"light": {DEVICE: info}}
        ),
    ):
        raise RuntimeError("failure")
    adapter.StopDiscovery.assert_called_once()
    device.Disconnect.assert_called_once()
