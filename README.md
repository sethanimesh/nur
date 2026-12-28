# Nur

Nur runs on a home server. Home Assistant connects to devices, the Nur integration runs scenes and automations, and a small Preact client shows live state. Phones and computers can disconnect while a routine is running.

## Private configuration

Copy `deployment/.env.example` to `deployment/.env` and replace the example network and user settings before deployment. Keep credentials and pairing records outside Git.

Android uses system certificates by default. For a private CA, place a domain-specific Android network security policy in `web/android/app/src/main/res/xml/network_security_config.xml`. Git ignores this local override.

## Run a private lab

Use uv with Python 3.14 and Node 24 LTS. The lab has its own account, a simulated dimmable light and no Apple Home exports. Leave real devices in the production profile.

```sh
uv sync --locked --group lab
(cd web && npm ci && npm run build)
bash tools/lab.sh
```

In another terminal, run the following after Home Assistant starts.

```sh
.venv/bin/python tools/lab_setup.py
bash tools/check.sh --e2e
```

Open [the loopback lab](http://127.0.0.1:18123/local/nur/index.html). The owner file at `.local/lab-owner.json` is private. Close the lab with Ctrl+C. Restart it after changing Python. Rebuild with `cd web && npm run build`, then run `.venv/bin/python tools/lab_publish.py` at the repository root to replace the lab's web files.

The browser test uses Chrome on macOS or the browser at `CHROME_BIN`. Else install a matching test browser with `cd web && npx playwright install chromium`. The timer test takes up to 70 seconds. `bash tools/check.sh` runs the static checks, unit tests and web build without a running lab.

## Contracts

| Area | Implementation |
| --- | --- |
| Auth and updates | Home Assistant authorization code flow and authenticated WebSockets. The web client holds tokens in memory. Nur requires an administrator. Every household member should have an individual account. |
| Hardware | The adapter reads entity registry IDs and live capability flags. Brightness and volume use percentages, colour uses RGB and white temperature uses kelvin. A device can link several approved routes. No automatic merge or fallback retry. |
| Setup | Connect via the manufacturer's app once. Add a discovered entity or start a WiZ, Yeelight or Samsung TV flow using its LAN address. Choose one room. Opt into existing automation actions explicitly. |
| Settings | Versioned Home Assistant storage holds Nur IDs, selected routes, room labels and rules. The revision check rejects stale simultaneous edits. State snapshots are from the server. |
| Execution | Manual, daily server-time and state triggers. Scenes, delays, nested conditions, branches, cancellation and activity history. A running rule ignores retriggers. No catch-up after outages. |
| Overrides | Manual or detected external changes take precedence for that device in the current run. A newer routine takes precedence when it claims that device. Room dimming and colour affect lit lights only. |
| Failures | Offline, unsupported, timeout and unknown-condition actions are skipped. A rejected command stops its sequence. A one-way remote command is marked sent. Commands are not queued across reconnects. |
| Apple Home | Explicit Home Assistant HomeKit Bridge exports, with one bridge per room and a separate accessory per TV. No Homebridge runtime. |
| Android | Capacitor wraps the same build. The system browser handles sign-in with PKCE and a one-time callback. The app keeps credentials in memory. A native build and physical handset acceptance are pending. |

## Layout

- `custom_components/nur` contains the transport adapter, pairing, data validation, execution engine and admin WebSocket handlers.
- `web/src` contains the browser application and the separate Android sign-in path. `web/android` is the Capacitor project.
- `deployment` contains the server configuration, immutable image references, local HTTPS proxy and isolated lab profile.
- `tools` contains local tests, HomeKit package generation and release scripts. `tests` covers the Python components.

## WebSocket interface

Connect to Home Assistant's authenticated `/api/websocket`. Subscribe to `nur/subscribe` for a complete initial snapshot and subsequent updates. The snapshot contains `api`, `sequence`, `revision`, `devices`, `routes`, `routines`, `active` and recent history. Use `nur/snapshot` for a single read. The remaining commands accept a `body` object.

| Message | Purpose |
| --- | --- |
| `nur/pair` | Start a supported Home Assistant flow using a platform and local device host. |
| `nur/device` | Add, edit or preview removal with a revision. Permanent removal needs confirmation. |
| `nur/command` | Supply a unique requestId, one device or room, and supported values. The in-memory cache covers the last 256 IDs. |
| `nur/routine` | Save or delete with a revision. Run or cancel using an ID. |
| `nur/history` | Read the most recent 100 entries without a body. The snapshot contains up to 40. |

See [frontend types](web/src/domain.ts) and [server validation](custom_components/nur/model.py) for the complete action shapes. Settings are persisted immediately. Recent activity is bounded and saved on graceful shutdown. It is not a durable audit trail.

## Apple Home availability

When several accessories go unavailable together, match them to their HomeKit bridge and compare the underlying Home Assistant states. The [Wi-Fi discovery guide](docs/homekit-wifi.md) covers direct Bonjour queries, multicast delivery, diagnostics and rollback. It also explains how to check the separate Android ceiling-light link.
