"""Start only supported, interactive Home Assistant configuration flows."""

from ipaddress import IPv4Address, IPv4Interface, IPv4Network

from homeassistant.components.network import async_get_adapters
from homeassistant.config_entries import SOURCE_USER
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from .model import Data, Invalid, require

SUPPORTED = {"wiz", "yeelight", "samsungtv"}
PRIVATE = tuple(IPv4Network(n) for n in ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12"))


def local_device(value: str, adapters: list) -> str:
    try:
        require(isinstance(value, str), "Enter the local device address")
        ip = IPv4Address(value)
    except ValueError as exc:
        raise Invalid("Enter the device’s Wi-Fi IPv4 address") from exc
    interfaces = [
        IPv4Interface((r["address"], r["network_prefix"]))
        for a in adapters
        if a["enabled"]
        for r in a["ipv4"]
    ]
    require(
        any(ip in net for net in PRIVATE)
        and all(ip != iface.ip for iface in interfaces)
        and any(
            ip in iface.network
            and ip not in (iface.network.network_address, iface.network.broadcast_address)
            for iface in interfaces
        ),
        "Choose a device on an enabled home network",
    )
    return str(ip)


async def pair(hass: HomeAssistant, body: Data) -> Data:
    platform = body.get("platform")
    require(platform in SUPPORTED, "Use Home Assistant to pair this device")
    host = local_device(body.get("host"), await async_get_adapters(hass))
    flows = hass.config_entries.flow
    result = await flows.async_init(platform, context={"source": SOURCE_USER}, data={"host": host})
    if result["type"] == FlowResultType.CREATE_ENTRY:
        return {"message": "Paired. Select the new connection below once it appears."}
    if result["type"] == FlowResultType.ABORT:
        if result.get("reason") in ("already_configured", "already_in_progress"):
            return {
                "message": "Already connected or pending in Home Assistant. Review your existing connections."
            }
        raise Invalid("Pairing stopped. Check power and local access in the manufacturer’s app.")
    # Unsupported PIN and cloud flows must continue in Home Assistant. Never relay a
    # manufacturer's form, credentials or session identifiers to a Nur browser.
    if result["type"] == FlowResultType.FORM:
        flows.async_abort(result["flow_id"])
        if result.get("step_id") == "pairing":
            raise Invalid(
                "The TV didn’t grant access. Retry with the TV on and choose Allow on its screen."
            )
        if result.get("step_id") == "user":
            raise Invalid(
                "Couldn’t connect. Check the Wi-Fi address and enable LAN control in the manufacturer’s app."
            )
    raise Invalid("This model needs additional steps. Pair it in Home Assistant.")
