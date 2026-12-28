package app.nur.home;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles zero-wakelock {@link android.app.AlarmManager} transitions for motion-wake quiet hours
 * and false-wake cooldown expiry, plus clock/timezone/boot rescheduling.
 */
public final class MotionScheduleReceiver extends BroadcastReceiver {
    public static final String ACTION_SCHEDULE_BOUNDARY =
            "app.nur.home.ACTION_MOTION_SCHEDULE_BOUNDARY";
    public static final String ACTION_COOLDOWN_EXPIRED =
            "app.nur.home.ACTION_MOTION_COOLDOWN_EXPIRED";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            // Clear elapsedRealtime-based cooldown/backoff timestamps that are invalid across boot.
            context.getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putLong(MotionWakeController.KEY_MOTION_COOLDOWN_UNTIL_MS, 0L)
                    .putInt(MotionWakeController.KEY_CONSECUTIVE_FALSE_WAKES, 0)
                    .putLong(MotionWakeController.KEY_LAST_MOTION_WAKE_ELAPSED_MS, 0L)
                    .apply();
            MotionWakeService.syncFromPrefs(context, true);
            return;
        }
        if (ACTION_SCHEDULE_BOUNDARY.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            MotionWakeService.syncFromPrefs(context, true);
            return;
        }
        if (ACTION_COOLDOWN_EXPIRED.equals(action)) {
            MotionWakeService.onCooldownAlarmFired(context);
        }
    }
}
