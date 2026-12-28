package app.nur.home;

import android.app.admin.DeviceAdminReceiver;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

/**
 * Optional, user-enabled Device Admin receiver used solely for {@link
 * DevicePolicyManager#lockNow()} so Nur can turn off the display immediately on sleep without
 * waiting for Android's system screen timeout.
 */
public final class NurDeviceAdminReceiver extends DeviceAdminReceiver {
    public static ComponentName componentName(Context context) {
        return new ComponentName(context.getApplicationContext(), NurDeviceAdminReceiver.class);
    }

    public static boolean isAdminActive(Context context) {
        DevicePolicyManager dpm =
                (DevicePolicyManager)
                        context.getApplicationContext()
                                .getSystemService(Context.DEVICE_POLICY_SERVICE);
        return dpm != null && dpm.isAdminActive(componentName(context));
    }

    public static boolean lockNowIfActive(Context context) {
        DevicePolicyManager dpm =
                (DevicePolicyManager)
                        context.getApplicationContext()
                                .getSystemService(Context.DEVICE_POLICY_SERVICE);
        if (dpm == null || !dpm.isAdminActive(componentName(context))) {
            return false;
        }
        try {
            dpm.lockNow();
            return true;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    public static void removeAdminIfActive(Context context) {
        DevicePolicyManager dpm =
                (DevicePolicyManager)
                        context.getApplicationContext()
                                .getSystemService(Context.DEVICE_POLICY_SERVICE);
        ComponentName cn = componentName(context);
        if (dpm != null && dpm.isAdminActive(cn)) {
            try {
                dpm.removeActiveAdmin(cn);
            } catch (SecurityException ignored) {
                // Already removed or restricted.
            }
        }
    }

    @Override
    public void onDisabled(Context context, Intent intent) {
        super.onDisabled(context, intent);
        context.getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(MotionWakeController.KEY_INSTANT_SLEEP_ENABLED, false)
                .apply();
    }
}
