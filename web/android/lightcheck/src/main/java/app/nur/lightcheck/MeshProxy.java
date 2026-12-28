package app.nur.lightcheck;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothStatusCodes;
import android.os.Build;
import java.util.Locale;
import java.util.UUID;

/** Standard Mesh GATT transport checks only. No data is sent to a mesh input characteristic. */
final class MeshProxy {
    static final UUID SERVICE = uuid(0x1828);
    static final UUID DATA_OUT = uuid(0x2ade);
    private static final UUID CCCD = uuid(0x2902);

    private MeshProxy() {}

    private static UUID uuid(int id) {
        return UUID.fromString(String.format(Locale.ROOT, "0000%04x-0000-1000-8000-00805f9b34fb", id));
    }

    private static boolean hasTransport(BluetoothGattService service, UUID input, UUID output) {
        if (service == null) return false;
        BluetoothGattCharacteristic in = service.getCharacteristic(input);
        BluetoothGattCharacteristic out = service.getCharacteristic(output);
        return in != null && out != null
                && (in.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                && (out.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
    }

    static boolean provisioningAvailable(BluetoothGatt link) {
        return hasTransport(link.getService(uuid(0x1827)), uuid(0x2adb), uuid(0x2adc));
    }

    static boolean available(BluetoothGatt link) {
        return hasTransport(link.getService(SERVICE), uuid(0x2add), DATA_OUT);
    }

    @SuppressWarnings("deprecation")
    @SuppressLint("MissingPermission")
    static boolean subscribe(BluetoothGatt link) {
        // Only use an unbonded, temporary subscription. A bonded peer could save its CCCD.
        if (link.getDevice().getBondState() != BluetoothDevice.BOND_NONE) return false;
        BluetoothGattCharacteristic out = link.getService(SERVICE).getCharacteristic(DATA_OUT);
        BluetoothGattDescriptor config = out.getDescriptor(CCCD);
        if (config == null || !link.setCharacteristicNotification(out, true)) return false;
        byte[] enable = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE;
        if (Build.VERSION.SDK_INT >= 33) {
            return link.writeDescriptor(config, enable) == BluetoothStatusCodes.SUCCESS;
        }
        return config.setValue(enable) && link.writeDescriptor(config);
    }

    static boolean isOutput(BluetoothGattCharacteristic ch) {
        return DATA_OUT.equals(ch.getUuid()) && ch.getService() != null
                && SERVICE.equals(ch.getService().getUuid());
    }
}
