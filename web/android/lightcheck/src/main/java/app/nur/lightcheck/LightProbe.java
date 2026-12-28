package app.nur.lightcheck;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import java.util.Arrays;

/** One foreground session. The activity checks permissions and cancels the session on stop. */
@SuppressLint("MissingPermission")
final class LightProbe {
    private static final ParcelUuid MESH_PROXY = new ParcelUuid(MeshProxy.SERVICE);
    private static final long SCAN_MS = 30000;
    private static final long LINK_MS = 30000;
    private static final long SERVICES_MS = 10000;

    interface Listener {
        void show(int title, String note, String detail, boolean done);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Context context;
    private final Listener listener;
    private final String address;
    private final Advertisement ad = new Advertisement();
    private long scanEnd;
    private BluetoothLeScanner scanner;
    private BluetoothGatt link;
    private final MeshReception rx = new MeshReception();
    private boolean waitingForMtu;
    private boolean listening;
    private boolean retried;
    private boolean connected;
    private boolean closed;
    private String services = "";
    private String retry = "";
    private Runnable deadline;

    LightProbe(Context context, String address, Listener listener) {
        this.context = context;
        this.address = address;
        this.listener = listener;
    }

    private void timeout(long delay, Runnable next) {
        if (deadline != null) main.removeCallbacks(deadline);
        deadline = next;
        main.postDelayed(next, delay);
    }

    void start(BluetoothLeScanner scanner) {
        this.scanner = scanner;
        scanEnd = SystemClock.elapsedRealtime() + SCAN_MS;
        ScanFilter target = new ScanFilter.Builder().setDeviceAddress(address).build();
        ScanSettings settings = new ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        try {
            ScanFilter proxy = new ScanFilter.Builder().setServiceUuid(MESH_PROXY).build();
            scanner.startScan(Arrays.asList(target, proxy), settings, scan);
            tick();
            timeout(SCAN_MS, () -> {
                if (ad.count == 0) finish(R.string.missing, R.string.missing_hint);
                else if (ad.hasMatchingProxy()) finish(R.string.nearby, R.string.nearby_hint);
                else finish(R.string.broadcast, R.string.broadcast_hint);
            });
        } catch (IllegalStateException | SecurityException e) {
            finish(R.string.failed, R.string.unavailable);
        }
    }

    private void tick() {
        if (scanner == null) return;
        long seconds = Math.max(0, (scanEnd - SystemClock.elapsedRealtime() + 999) / 1000);
        listener.show(R.string.scanning, context.getString(R.string.wait, seconds), details(false), false);
        if (seconds > 0) main.postDelayed(this::tick, 1000);
    }

    private final ScanCallback scan = new ScanCallback() {
        @Override public void onScanFailed(int errorCode) {
            main.post(() -> {
                if (scanner == null) return;
                close();
                listener.show(R.string.failed, context.getString(R.string.scan_failure, errorCode), "", true);
            });
        }

        @Override public void onScanResult(int type, ScanResult result) {
            main.post(() -> {
                if (scanner == null) return;
                try {
                    BluetoothDevice device = result.getDevice();
                    ScanRecord record = result.getScanRecord();
                    if (!address.equals(device.getAddress())) {
                        if (record != null && result.isConnectable()) {
                            ad.observeProxy(record.getServiceData(MESH_PROXY));
                        }
                        return;
                    }
                    ad.add(result.isConnectable(), result.getRssi(), record == null ? null : record.getBytes());
                    if (result.isConnectable()) connect(device);
                } catch (IllegalStateException | SecurityException e) {
                    finish(R.string.failed, R.string.unavailable);
                }
            });
        }
    };

    private void connect(BluetoothDevice device) {
        stopScan();
        update(R.string.connecting, R.string.connect_hint);
        link = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE);
        if (link == null) {
            finish(R.string.no_link, R.string.link_hint);
            return;
        }
        timeout(LINK_MS, () -> finish(R.string.timeout, R.string.link_hint));
    }

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int state) {
            main.post(() -> {
                if (gatt != link) return;
                if (status != BluetoothGatt.GATT_SUCCESS || state == BluetoothProfile.STATE_DISCONNECTED) {
                    connectionFailed(status);
                } else if (!connected && state == BluetoothProfile.STATE_CONNECTED) {
                    connected = true;
                    update(R.string.discovering, R.string.discover_hint);
                    try {
                        if (!gatt.discoverServices()) {
                            finish(R.string.no_services, R.string.services_hint);
                            return;
                        }
                        timeout(SERVICES_MS, () -> finish(R.string.no_services, R.string.services_hint));
                    } catch (IllegalStateException | SecurityException e) {
                        finish(R.string.failed, R.string.unavailable);
                    }
                }
            });
        }

        @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) {
            main.post(() -> {
                if (gatt != link) return;
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    connectionFailed(status);
                    return;
                }
                StringBuilder ids = new StringBuilder();
                for (BluetoothGattService service : gatt.getServices()) {
                    String id = service.getUuid().toString();
                    if (id.startsWith("0000") && id.endsWith("-0000-1000-8000-00805f9b34fb")) {
                        id = id.substring(4, 8);
                    }
                    ids.append("\nGATT · ").append(id);
                }
                services = ids.toString();
                if (ids.length() == 0) {
                    finish(R.string.no_services, R.string.services_hint);
                } else if (MeshProxy.available(gatt)) {
                    prepareProxy(gatt);
                } else if (MeshProxy.provisioningAvailable(gatt)) {
                    finish(R.string.provision, R.string.provision_hint);
                } else {
                    finish(R.string.other, R.string.other_hint);
                }
            });
        }

        @Override public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
            main.post(() -> {
                if (link != gatt || !waitingForMtu) return;
                if (status == BluetoothGatt.GATT_SUCCESS) services += "\nMTU · " + mtu;
                listen(gatt);
            });
        }

        @Override public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor descriptor, int status) {
            main.post(() -> {
                if (gatt != link || !listening) return;
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    services += "\nCCCD status · " + status;
                    finish(R.string.proxy, R.string.no_subscription);
                } else {
                    services += "\n" + context.getString(R.string.subscribed);
                    update(R.string.proxy, R.string.listening);
                }
            });
        }

        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic ch) {
            notification(gatt, ch, ch.getValue());
        }

        @Override public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic ch, byte[] value) {
            notification(gatt, ch, value);
        }
    };

    private void prepareProxy(BluetoothGatt gatt) {
        // 69 bytes fit a maximum-size Mesh Proxy PDU plus the ATT overhead.
        // Some older stacks decline the exchange. Fall back to segmented notifications.
        waitingForMtu = true;
        try {
            if (gatt.requestMtu(69)) {
                timeout(4000, () -> listen(gatt));
                return;
            }
        } catch (IllegalStateException | SecurityException e) {
            finish(R.string.proxy, R.string.no_subscription);
            return;
        }
        listen(gatt);
    }

    private void listen(BluetoothGatt gatt) {
        waitingForMtu = false;
        listening = true;
        try {
            if (!MeshProxy.subscribe(gatt)) {
                finish(R.string.proxy, R.string.no_subscription);
                return;
            }
        } catch (IllegalStateException | SecurityException e) {
            finish(R.string.proxy, R.string.no_subscription);
            return;
        }
        update(R.string.proxy, R.string.listening);
        timeout(15000, this::finishListening);
    }

    private void notification(BluetoothGatt gatt, BluetoothGattCharacteristic ch, byte[] value) {
        if (!MeshProxy.isOutput(ch) || value == null || value.length < 2) return;
        int header = value[0] & 0xff;
        int first = value[1] & 0xff;
        int size = value.length - 1;
        main.post(() -> {
            if (gatt != link || !listening) return;
            rx.accept(header, first, size);
            if (rx.beacon) finishListening();
        });
    }

    private void finishListening() {
        if (rx.beacon) finish(R.string.received, R.string.received_hint);
        else if (rx.notifications > 0) finish(R.string.data, R.string.data_hint);
        else finish(R.string.proxy, R.string.proxy_hint);
    }

    private void connectionFailed(int status) {
        if (listening) {
            services += "\nGATT status · " + status;
            finishListening();
            return;
        }
        // Some older Android stacks report a transient GATT_ERROR on a quick reconnect.
        if (!retried && status == 133 && link != null) {
            retried = true;
            retry = "\n" + context.getString(R.string.retried);
            BluetoothDevice device = link.getDevice();
            releaseLink();
            update(R.string.retrying, R.string.retry_hint);
            timeout(2000, () -> {
                try {
                    connect(device);
                } catch (IllegalStateException | SecurityException e) {
                    finish(R.string.failed, R.string.unavailable);
                }
            });
            return;
        }
        services = "\nGATT status · " + status;
        if (connected) finish(R.string.no_services, R.string.services_hint);
        else finish(R.string.no_link, R.string.link_hint);
    }

    private String details(boolean scanComplete) {
        if (ad.count == 0) return "";
        String count = context.getString(R.string.signal, ad.count);
        String range = ad.min == ad.max ? context.getString(R.string.strength, ad.min)
                : context.getString(R.string.range, ad.min, ad.max);
        String offers = context.getString(R.string.offers, ad.offers);
        String types = ad.features.isEmpty() ? "" : "\n" + String.join("\n", ad.features);
        String proxy = scanComplete && ad.hasNetworkId() && !ad.hasMatchingProxy() && ad.offers == 0
                ? "\n" + context.getString(R.string.no_proxy) : "";
        String received = rx.notifications == 0 ? ""
                : "\n" + context.getString(R.string.notifications, rx.notifications);
        return count + "\n" + range + "\n" + offers + received + retry + proxy + types + services;
    }

    private void update(int title, int hint) {
        listener.show(title, context.getString(hint), details(false), false);
    }

    private void finish(int title, int hint) {
        if (closed) return;
        close();
        listener.show(title, context.getString(hint), details(title == R.string.broadcast), true);
    }

    void cancel() {
        finish(R.string.cancelled, R.string.instructions);
    }

    private void stopScan() {
        if (scanner == null) return;
        try {
            scanner.stopScan(scan);
        } catch (IllegalStateException | SecurityException ignored) {
            // Bluetooth was switched off or permission was revoked during the check.
        }
        scanner = null;
    }

    private void close() {
        closed = true;
        main.removeCallbacksAndMessages(null);
        stopScan();
        releaseLink();
    }

    private void releaseLink() {
        connected = false;
        waitingForMtu = false;
        if (link != null) {
            try {
                link.disconnect();
            } catch (IllegalStateException | SecurityException ignored) {
                // The adapter may have disappeared.
            }
            try {
                link.close();
            } catch (IllegalStateException | SecurityException ignored) {
                // No longer registered with the adapter.
            }
            link = null;
        }
    }
}
