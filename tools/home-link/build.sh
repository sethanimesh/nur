#!/bin/bash
# Build a private, per-household menu bar app using the verified bridge record.
set -eu
umask 077
cd "$(dirname "$0")/../.."
record=${1:?Pass a private Home Assistant zeroconf discovery record}
hostname=${2:?Pass the advertised bridge .local. hostname}
dest="output/wipro-panel/Nur Home Link.app"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
app="$temp/Nur Home Link.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$temp/Nur.iconset"
python3 - "$record" "$hostname" "$contents" <<'PY'
import json, pathlib, plistlib, sys
record = json.loads(pathlib.Path(sys.argv[1]).read_text())
dest = pathlib.Path(sys.argv[3])
if record["type"] != "_hap._tcp.local." or not record["name"].endswith("._hap._tcp.local."):
    raise ValueError("Wrong service type")
ipv4, = (ip for ip in record["ip_addresses"] if ":" not in ip)
config = dict(name=record["name"].removesuffix("._hap._tcp.local."), address=ipv4,
              host=sys.argv[2], port=record["port"], properties=record["properties"])
(dest / "Resources" / "bridge.json").write_text(json.dumps(config))
info = dict(CFBundleIdentifier="app.nur.homelink", CFBundleExecutable="NurHomeLink",
            CFBundleName="Nur Home Link", CFBundlePackageType="APPL", CFBundleVersion="1",
            CFBundleShortVersionString="1.0", LSUIElement=True, CFBundleIconFile="Nur",
            NSLocalNetworkUsageDescription="Check the Nur server on your home network so Apple Home can find the Main Room bridge.")
(dest / "Info.plist").write_bytes(plistlib.dumps(info))
PY
for size in 16 32 128 256 512; do
    sips -s format png -z "$size" "$size" web/public/nur.svg \
        --out "$temp/Nur.iconset/icon_${size}x${size}.png" >/dev/null
    sips -s format png -z "$((size * 2))" "$((size * 2))" web/public/nur.svg \
        --out "$temp/Nur.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil --convert icns "$temp/Nur.iconset" --output "$contents/Resources/Nur.icns"
swiftc -swift-version 5 -warnings-as-errors -O tools/home-link/main.swift -o "$contents/MacOS/NurHomeLink"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
mkdir -p "$(dirname "$dest")"
ditto "$app" "$dest"
codesign --verify --strict "$dest"
printf 'Built %s\n' "$dest"
