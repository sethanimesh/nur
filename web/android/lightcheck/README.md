# Nur Light Check

A foreground Android test for a single Bluetooth LE light. It installs as
`app.nur.lightcheck`, separately from the Nur panel. It has no internet permission,
background service, boot receiver, or dependency on Home Assistant.

## Run on a phone

With the Android project dependencies, JDK 21 and Android SDK 36 installed, run
these commands from `web/android`. Use a phone running Android 8 or later.
The standalone diagnostic also builds on JDK 17. The main Capacitor app requires JDK 21.

```sh
./gradlew :lightcheck:testDebugUnitTest :lightcheck:lintDebug :lightcheck:assembleDebug
adb install -r lightcheck/build/outputs/apk/debug/lightcheck-debug.apk
adb shell am start -n app.nur.lightcheck/.CheckActivity
```

1. Turn on Bluetooth and leave the wall switch on. To test for a busy link,
   close the vendor app and disconnect other phones from the light.
2. Enter the **MAC** from the light’s device information screen. The field
   accepts twelve hex digits with optional colon or hyphen separators.
3. Tap **Check connection**. Android 8 and 9 require approximate location
   permission for the scan. Android 10 and 11 require precise location
   permission. These releases also need the Location switch enabled.
   Android 12 and later use Nearby devices. No location coordinates are read.
4. Keep the app visible. The scan lasts up to 30 seconds. If the target advertises
   a connection, allow another 30 seconds for the link and 10 seconds for
   service discovery. The app requests an ATT MTU of 69 bytes, then listens
   for notifications for up to 15 seconds. On Android GATT error 133 it retries
   the connection once after a short delay. Tap **Stop check** or leave the
   activity to cancel. Select **Technical details** for the service list and
   negotiated MTU, if available.

Only the last address is saved in private app preferences. To remove the test
app and this preference, use `adb uninstall app.nur.lightcheck`.

## Reading the result

| Result | What the phone established |
| --- | --- |
| No signal detected | The address did not appear during the scan. Check power, range and the address. |
| Broadcast only | The phone saw the address but no connectable advertisements. A secure mesh beacon indicates a mesh network. It grants no control. |
| Mesh route detected | A connectable proxy at another address advertised the same public network ID. This is a candidate only. The app does not contact it. |
| Connected, no standard mesh proxy | Service discovery worked. The expected proxy service and characteristic properties were absent. A vendor protocol may still exist. |
| Mesh setup available | A provisioning service was visible. Nothing has been paired or provisioned. |
| Mesh proxy found | The standard service and characteristic properties were detected. The result explains whether the subscription or incoming data was missing. |
| Mesh data received | A notification arrived from the proxy. |
| Mesh link verified | The phone received a complete beacon frame over a live GATT connection. |

The scanner accepts the specified address and advertisements for the standard
Mesh Proxy Service. Only the specified address is eligible for connection. No
pairing, reset, provisioning or lighting commands are performed. The only
descriptor write enables the standard Proxy Data Out notification (0x2902) on
an unbonded connection. It ends on disconnect. No values are written to Proxy
Data In or to any vendor characteristic. The test counts notifications and
checks framing without retaining their contents. Network IDs
are compared in memory only after a secure beacon arrives. A private identity,
a proxy that has stopped advertising, or a short scan can hide a route. A public
network ID match does not authenticate a device.

A **Mesh link verified** result confirms an incoming PDU with the framing and
length of a Secure Network beacon on the proxy connection. It does not
authenticate its contents, prove command delivery, or check authorization.
The **Mesh data received** result is weaker. A notification arrived without
a complete recognizable beacon. A silent session can occur even after the
device has accepted the subscription.

The check uses [Android ScanResult](https://developer.android.com/reference/android/bluetooth/le/ScanResult)
and the [Bluetooth Mesh protocol](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/MshPRT_v1.1/out/en/index-en.html),
especially sections 3.10 and 7.2. A matching Mesh Proxy Service (0x1828) must
offer data in (0x2ADD, write without response) and data out (0x2ADE, notify).
The equivalent setup service uses 0x1827, 0x2ADB and 0x2ADC.
