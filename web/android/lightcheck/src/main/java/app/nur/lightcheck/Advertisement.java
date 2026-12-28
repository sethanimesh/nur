package app.nur.lightcheck;

import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;

/** Session-only summary. Only a public network ID is compared, never logged or persisted. */
final class Advertisement {
    private byte[] networkId;
    private boolean proxyMatch;
    int count;
    int offers;
    int min = Integer.MAX_VALUE;
    int max = Integer.MIN_VALUE;
    final Set<String> features = new TreeSet<>();

    static String address(String input) {
        String value = input.trim();
        if (!value.matches("(?i)[0-9a-f]{2}([:-]?)[0-9a-f]{2}(?:\\1[0-9a-f]{2}){4}")) return "";
        String hex = value.replace(":", "").replace("-", "");
        return hex.toUpperCase(Locale.ROOT).replaceAll("..(?!$)", "$0:");
    }

    void add(boolean connectable, int rssi, byte[] data) {
        count++;
        if (connectable) offers++;
        min = Math.min(min, rssi);
        max = Math.max(max, rssi);
        if (data == null) return;
        for (int offset = 0; offset < data.length; ) {
            int size = data[offset++] & 0xff;
            int end = offset + size;
            if (size == 0 || end > data.length) break;
            int type = data[offset++] & 0xff;
            switch (type) {
                case 0x02:
                case 0x03:
                    for (int i = offset; i + 1 < end; i += 2) service(data, i);
                    break;
                case 0x16:
                    if (size >= 3) service(data, offset);
                    break;
                case 0x29: features.add("Mesh setup broadcast"); break;
                case 0x2a: features.add("Mesh message"); break;
                case 0x2b:
                    if (size == 23 && data[offset] == 1) {
                        // Mesh Protocol 3.10.3. Type, flags, then the public 8-byte Network ID.
                        networkId = Arrays.copyOfRange(data, offset + 2, offset + 10);
                        features.add("Secure mesh beacon");
                    } else if (size >= 20 && data[offset] == 0) {
                        features.add("Unprovisioned beacon");
                    } else if (size == 28 && data[offset] == 2) {
                        features.add("Private mesh beacon");
                    } else {
                        features.add("Mesh beacon");
                    }
                    break;
                case 0xff: features.add("Manufacturer data"); break;
                case 0x01:
                case 0x08:
                case 0x09:
                case 0x0a: break;
                default: features.add(String.format(Locale.ROOT, "AD type %02X", type));
            }
            offset = end;
        }
    }

    boolean hasNetworkId() {
        return networkId != null;
    }

    boolean hasMatchingProxy() {
        return proxyMatch;
    }

    // Mesh Protocol 7.2.2.2.2. Only a plain Network ID is comparable without credentials.
    void observeProxy(byte[] serviceData) {
        if (networkId == null || serviceData == null || serviceData.length != 9 || serviceData[0] != 0) return;
        if (Arrays.equals(networkId, Arrays.copyOfRange(serviceData, 1, 9))) proxyMatch = true;
    }

    private void service(byte[] data, int offset) {
        int uuid = (data[offset] & 0xff) | ((data[offset + 1] & 0xff) << 8);
        switch (uuid) {
            case 0x1827: features.add("Mesh setup · 1827"); break;
            case 0x1828: features.add("Mesh proxy · 1828"); break;
            default: features.add(String.format(Locale.ROOT, "Service %04X", uuid));
        }
    }
}
