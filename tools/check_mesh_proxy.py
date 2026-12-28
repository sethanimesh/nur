"""Check one Bluetooth Mesh proxy on Linux without provisioning or sending mesh commands.

Run on the BlueZ host with python3-dbus and python3-gi available to the user.
Listens to one unbonded device for one complete Secure Network beacon frame.
No mesh keys are needed. The check validates framing, not authenticity or control.
"""

import argparse
import re
import time
from contextlib import ExitStack, contextmanager

BLUEZ = "org.bluez"
ADAPTER = "org.bluez.Adapter1"
DEVICE = "org.bluez.Device1"
SERVICE = "org.bluez.GattService1"
CHAR = "org.bluez.GattCharacteristic1"
PROPERTIES = "org.freedesktop.DBus.Properties"
PROXY = "00001828-0000-1000-8000-00805f9b34fb"
DATA_IN = "00002add-0000-1000-8000-00805f9b34fb"
DATA_OUT = "00002ade-0000-1000-8000-00805f9b34fb"


class Beacon:
    """Track message length across ATT notifications without storing the message."""

    def __init__(self):
        self.pending = 0
        self.notifications = 0

    def accept(self, value):
        if not 2 <= len(value) <= 66:
            self.pending = 0
            return False
        self.notifications += 1
        header, first = int(value[0]), int(value[1])
        amount = len(value) - 1
        previous, self.pending = self.pending, 0
        if header & 63 != 1:
            return False
        segment = header >> 6
        if segment == 0:
            return first == 1 and amount == 22
        if segment == 1 and first == 1 and amount < 22:
            self.pending = amount
        if segment == 2 and previous and previous + amount < 22:
            self.pending = previous + amount
        return segment == 3 and previous > 0 and previous + amount == 22


def output_path(objects, target):
    """Only accept a notify characteristic on this device's standard proxy service."""
    for path, attributes in objects.items():
        service = attributes.get(SERVICE, {})
        if service.get("Device") != target or service.get("UUID") != PROXY:
            continue
        channels = {
            attr["UUID"]: (key, attr["Flags"])
            for key, node in objects.items()
            if (attr := node.get(CHAR)) and attr.get("Service") == path
        }
        if DATA_IN in channels and DATA_OUT in channels:
            if (
                "write-without-response" in channels[DATA_IN][1]
                and "notify" in channels[DATA_OUT][1]
            ):
                return channels[DATA_OUT][0]
    raise RuntimeError("Mesh Proxy Data In and Data Out were not found together.")


def wait_for(test, seconds, failure):
    end = time.monotonic() + seconds
    while not (value := test()):
        if time.monotonic() >= end:
            raise RuntimeError(failure)
        time.sleep(0.2)
    return value


@contextmanager
def connect(interface, adapter_path, target, objects):
    adapter = interface(adapter_path, ADAPTER)

    def advertising():
        info = objects().get(target, {}).get(DEVICE, {})
        if info.get("Connected") or info.get("Paired") or info.get("Bonded"):
            raise RuntimeError("Device is in use or paired with this host. Leaving it alone.")
        if PROXY in info.get("UUIDs", []) and "RSSI" in info:
            return info
        return None

    device = None
    try:
        adapter.SetDiscoveryFilter({"Transport": "le", "DuplicateData": True})
        adapter.StartDiscovery()
        try:
            found = wait_for(advertising, 18, "No live advertisement for the target proxy.")
            print(f"Proxy seen at {int(found['RSSI'])} dBm", flush=True)
            candidate = interface(target, DEVICE)
            candidate.Connect(timeout=32)
            device = candidate
        finally:
            adapter.StopDiscovery()
        wait_for(
            lambda: objects().get(target, {}).get(DEVICE, {}).get("ServicesResolved"),
            10,
            "Service discovery timed out.",
        )
        yield
    finally:
        # Release only a connection made here, even if ending discovery failed.
        if device is not None and objects().get(target, {}).get(DEVICE, {}).get("Connected"):
            device.Disconnect(timeout=5)


def check(address, adapter):
    import dbus
    from dbus.mainloop.glib import DBusGMainLoop
    from gi.repository import GLib

    DBusGMainLoop(set_as_default=True)
    bus = dbus.SystemBus(private=True)

    def interface(path, name):
        return dbus.Interface(bus.get_object(BLUEZ, path), name)

    objects = interface("/", "org.freedesktop.DBus.ObjectManager").GetManagedObjects
    adapter_path = f"/org/bluez/{adapter}"
    target = adapter_path + "/dev_" + address.upper().replace(":", "_")
    try:
        with connect(interface, adapter_path, target, objects):
            snapshot = objects()
            path = output_path(snapshot, target)
            props = snapshot[path][CHAR]
            print("Proxy connected. ATT MTU", props.get("MTU", "unknown"), flush=True)
            notify = interface(path, CHAR)
            frame = Beacon()
            complete = False
            loop = GLib.MainLoop()

            def changed(name, changes, _invalid):
                nonlocal complete
                if name == CHAR and "Value" in changes and frame.accept(changes["Value"]):
                    complete = True
                    loop.quit()

            with ExitStack() as cleanup:
                signal = interface(path, PROPERTIES).connect_to_signal("PropertiesChanged", changed)
                cleanup.callback(signal.remove)
                notify.StartNotify(timeout=8)
                cleanup.callback(notify.StopNotify, timeout=5)
                timer = GLib.timeout_source_new_seconds(15)
                timer.set_callback(lambda *_: loop.quit())
                timer.attach()
                cleanup.callback(timer.destroy)
                if not complete:
                    loop.run()
            print("Notifications", frame.notifications)
            if not complete:
                raise RuntimeError("No complete beacon frame during the subscription.")
            print("Received a complete mesh beacon frame. Authorization not tested.")
        print("Released connection.")
    finally:
        bus.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("address", help="Bluetooth device address from the vendor app")
    parser.add_argument("--adapter", default="hci0")
    args = parser.parse_args()
    if not re.fullmatch(r"(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", args.address):
        parser.error("Provide a colon-separated Bluetooth device address.")
    if not re.fullmatch(r"hci[0-9]+", args.adapter):
        parser.error("Invalid Bluetooth adapter.")
    try:
        import dbus
    except ImportError:
        parser.exit(1, "Run on Linux with python3-dbus and python3-gi installed.\n")
    try:
        check(args.address, args.adapter)
    except (dbus.DBusException, RuntimeError) as error:
        parser.exit(1, f"Check stopped. {error}\n")
