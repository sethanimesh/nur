# Apple Home availability

## Identify the failing connection

Compare the unavailable tiles with the entity list in the server's private Apple package. Several unrelated lights and outlets can share a single HomeKit connection. A TV in accessory mode uses its own port. An independently paired lamp can stay online during a bridge outage.

1. Check the underlying Home Assistant states, their last changes and the MQTT broker log. An Android link that disconnected is a separate fault. Keep its offline status visible.
2. On the server, check `docker compose ps` and `ss -lnt` for the configured ports. Look for Wi-Fi disconnects and firewall blocks involving UDP 5353.
3. From the affected Wi-Fi, browse with `dns-sd -B _hap._tcp local.` on a Mac. Use `dns-sd -L "INSTANCE" _hap._tcp local.` and `dns-sd -G v4 HOST.local.` to check the advertised name, port and address. Check that a paired bridge has `sf=0`. Keep the checks open across multiple record expiries. Do not reset a paired bridge to troubleshoot missing advertisements.

Bonjour uses both multicast and [direct local queries](https://www.rfc-editor.org/rfc/rfc6762#section-5.5). A successful TCP connection by address can coexist with missing discovery records. If a firewall blocks direct queries, scope any [UFW rule](https://manpages.ubuntu.com/manpages/noble/man8/ufw.8.html) to the home interface, subnet and server address. For Wi-Fi multicast loss, also check [router multicast settings](https://www.home-assistant.io/integrations/homekit/#accessories-are-all-listed-as-not-responding).

## Optional Linux Wi-Fi helper

Use this only when the server's original advertisements fail to reach Apple clients. It replaces the previous announcement helper on the home server. The usual Home Assistant integration, exported entities, pairing data and network ports stay unchanged.

- The helper asks the local responder for current `_hap._tcp` records from an ephemeral port. It checks the exact configured names and ports, paired status and local IPv4 address. It preserves the current TXT configuration number. There is no saved copy of a previous answer.
- The helper delivers each multicast DNS packet to individual approved Wi-Fi addresses at the link layer. Only neighbors already known on the configured interface and subnet are eligible. Each existing one-minute invocation makes two independent attempts 30 seconds apart. The second attempt still runs if the first lookup times out. The helper never sends HomeKit commands, publishes device states, or contacts the MQTT broker.
- An isolated read-only container uses the running Home Assistant image. It has no access to the Home Assistant configuration, pairing keys or Docker socket. It opens a send-only Linux packet socket, drops its network capability before reading configuration or DNS, and exits after the second update. The Home Assistant container gets no extra privileges.

Keep `homekit-wifi.json` private on the server. Use the current interface and IPv4 prefix, exact advertised service names including the final dot, and the Wi-Fi addresses of only the approved Apple clients. The following values are examples.

```json
{
  "interface": "wlan0",
  "address": "192.168.50.20/24",
  "services": {
    "Nur Main Room 123456._hap._tcp.local.": 21063,
    "Samsung TV 55 ABCDEF._hap._tcp.local.": 21064
  },
  "receivers": ["02:00:00:00:01:02"]
}
```

Identify a client from its Wi-Fi settings and corroborate it with the active HomeKit connection and `ip -4 neigh show dev wlan0`. If the client changes its private Wi-Fi address, verify the new address before updating the list. A changed DHCP address on the same subnet does not require changing the receiver entry.

### Installation and rollback

Back up the existing helper and any private configuration first. Stage the two source files in the private Compose project directory. Run these commands there, substituting the actual staging path. The parent directory should stay private. The read-only Python file contains no household data and must be readable by the isolated container.

```sh
install -m 0444 "$stage/tools/homekit_wifi.py" homekit_wifi.py
install -m 0600 "$stage/deployment/announce-homekit.sh" announce-homekit.next
chmod 0600 homekit-wifi.json
sh announce-homekit.next --check
```

Verify both the live port list and the number of eligible clients. The diagnostic mode never opens a packet socket. A missing configured service makes this check fail. In normal operation, other paired services still get their updates. If an expected client is absent, check the Wi-Fi address and the server's neighbor table. Reopening the local Nur dashboard from that device can restore its neighbor entry after a server reboot.

Activate by renaming `announce-homekit.next` to `announce-homekit.sh` under the existing `.announce.lock`. Keep only the existing once-per-minute invocation. Verify discovery from the client and check `journalctl -t nur-homekit-wifi` for errors. To roll back, atomically restore the previous launcher under the same lock. Neither operation requires a Home Assistant restart.

## Ceiling light

Nur Wipro Link runs on the Android device near the light. Its Wi-Fi connection, Bluetooth and approved scenes are required. A stopped or unreachable Android device cannot control the light. The optional **Night sleep** setting disconnects the link from 10 PM to 7 AM by default.

Check the broker for `exceeded timeout` and the keepalive negotiated by the panel. The old 20-second setting could lose a session during brief sleep. The update uses 300 seconds and checks the connection when Android restores networking, [exits Doze](https://developer.android.com/training/monitoring-device-state/doze-standby), or opens the link. A sudden loss of power can take several minutes to register. Pausing explicitly publishes offline. The client uses a clean session and rejects retained commands.

With the existing signing identity, build and test from `web/android` using JDK 21 and Android SDK 36.

```sh
./gradlew :wiprolink:testDebugUnitTest :wiprolink:lintDebug :wiprolink:assembleDebug
adb -d shell pm path app.nur.wiprolink
adb -d install -r wiprolink/build/outputs/apk/debug/wiprolink-debug.apk
```

Only upgrade a previously provisioned panel. Keep the installed app and its private files if signature verification fails. Open Nur Wipro Link, check **Connected to Nur**, and verify that Home Assistant reports a real state. Check that sleeping and reconnecting produce no unsolicited power commands.
