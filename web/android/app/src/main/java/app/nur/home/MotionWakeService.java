package app.nur.home;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.TimeZone;

/**
 * Ultra-low-power pickup wake service using hardware one-shot wake-up trigger sensors only.
 *
 * <p>Holds <strong>no</strong> background {@code PARTIAL_WAKE_LOCK} while the screen is off.
 * Honors sleep/quiet hours via zero-wakelock {@link AlarmManager} boundaries, avoids trigger churn
 * during cooldown or critical battery, uses reboot-safe motion-wake handoff flags so false-wake
 * backoff never resets on Deep-Sleep wakes, and stops completely in {@code SYSTEM} standby or
 * quiet hours.
 */
public final class MotionWakeService extends Service {
    public enum WakeTriggerType {
        PICKUP("pickup"),
        SIGNIFICANT_MOTION("significant_motion"),
        NONE("none");

        public final String key;

        WakeTriggerType(String key) {
            this.key = key;
        }
    }

    public static final String EXTRA_WAKE_REASON = "nur_wake_reason";
    public static final String WAKE_REASON_MOTION = "motion";

    private static final String CHANNEL_ID = "nur_motion_wake";
    private static final int NOTIFICATION_ID = 4101;
    private static final int ALARM_REQUEST_BOUNDARY = 4102;
    private static final int ALARM_REQUEST_COOLDOWN = 4103;
    // AOSP Sensor.TYPE_TILT_DETECTOR (API 21+, special-trigger hardware wake-up sensor) and
    // Sensor.TYPE_PICK_UP_GESTURE (API 21+, one-shot hardware wake-up trigger).
    private static final int TYPE_TILT_DETECTOR = 22;
    private static final int TYPE_PICK_UP_GESTURE = 25;

    private static final long SETTLE_AFTER_SCREEN_OFF_MS = 1_800L;
    private static final long TILT_ARM_DELAY_MS = 1_500L;
    private static final long PROXIMITY_CHECK_TIMEOUT_MS = 300L;
    private static final long WAKE_SCREEN_HOLD_MS = 400L;
    private static final long WAKE_SCREEN_TIMEOUT_MS = 1_500L;
    private static final long PENDING_MOTION_WAKE_WINDOW_MS = 5_000L;
    private static final int CRITICAL_BATTERY_PCT = 10;

    private static final Object WAKE_LOCK_MONITOR = new Object();
    private static volatile boolean serviceRunning;
    private static volatile MotionWakeService runningInstance;
    private static volatile long pendingMotionWakeElapsedMs;
    private static PowerManager.WakeLock activeScreenWakeLock;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager powerManager;
    private SensorManager sensorManager;
    private Sensor wakeTriggerSensor;
    private Sensor tiltDetectorSensor;
    private WakeTriggerType wakeTriggerType = WakeTriggerType.NONE;
    private Sensor proximitySensor;

    private boolean receiverRegistered;
    private boolean triggerArmed;
    private boolean tiltArmed;
    private boolean enabled;
    private long ignoreTriggersBeforeMs;
    private boolean proximityCheckPending;
    private PowerManager.WakeLock proximityCheckWakeLock;
    private PowerManager.WakeLock tiltSettleWakeLock;

    private final Runnable armTiltRunnable =
            () -> {
                releaseTiltSettleWakeLock();
                if (!enabled || !isScreenOff() || !shouldStayActiveNow()) return;
                if (isCriticalBatteryUnplugged()) return;
                if (getRemainingCooldownMs(SystemClock.elapsedRealtime()) > 0L) return;
                registerTiltTriggerNow();
            };

    private final Runnable proximityTimeoutRunnable =
            () -> {
                if (!proximityCheckPending) return;
                cancelProximityCheck();
                // Fail open if an on-change proximity sensor does not emit during cold wake so
                // genuine pickups are never silently dropped (explicit near readings still block).
                if (enabled && isScreenOff() && shouldStayActiveNow()) {
                    wakeDeviceGently();
                }
            };

    private final SensorEventListener proximityListener =
            new SensorEventListener() {
                @Override
                public void onSensorChanged(SensorEvent event) {
                    if (!proximityCheckPending || event.values == null || event.values.length < 1) {
                        return;
                    }
                    float distance = event.values[0];
                    float maxRange = proximitySensor != null ? proximitySensor.getMaximumRange() : 5f;
                    boolean covered = distance < Math.min(maxRange, 3.0f);
                    cancelProximityCheck();
                    if (!enabled || !isScreenOff() || !shouldStayActiveNow()) return;
                    if (covered) {
                        // Phone is face-down or in a pocket/covered; re-arm silently.
                        armHardwareTriggerIfEligible();
                    } else {
                        wakeDeviceGently();
                    }
                }

                @Override
                public void onAccuracyChanged(Sensor sensor, int accuracy) {
                    // No-op.
                }
            };

    private final TriggerEventListener triggerListener =
            new TriggerEventListener() {
                @Override
                public void onTrigger(TriggerEvent event) {
                    triggerArmed = false;
                    handleHardwareWakeTrigger(true);
                }
            };

    private final SensorEventListener tiltListener =
            new SensorEventListener() {
                @Override
                public void onSensorChanged(SensorEvent event) {
                    handleHardwareWakeTrigger(false);
                }

                @Override
                public void onAccuracyChanged(Sensor sensor, int accuracy) {
                    // No-op.
                }
            };

    private void handleHardwareWakeTrigger(boolean fromOneShot) {
        if (!enabled || !isScreenOff() || proximityCheckPending) {
            return;
        }
        // Defense-in-depth quiet-hours / mode check in case Doze delayed the boundary alarm.
        if (!shouldStayActiveNow()) {
            disarmHardwareTrigger();
            cancelProximityCheck();
            syncFromPrefs(MotionWakeService.this, true);
            stopSelf();
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (now < ignoreTriggersBeforeMs) {
            if (fromOneShot) {
                armOneShotTrigger();
            }
            return;
        }
        long remainingCooldown = getRemainingCooldownMs(now);
        if (remainingCooldown > 0L) {
            // Leave hardware triggers disarmed until cooldown expires instead of churning AP wakes.
            disarmHardwareTrigger();
            scheduleCooldownAlarm(MotionWakeService.this, now + remainingCooldown);
            return;
        }
        if (isCriticalBatteryUnplugged()) {
            // Leave hardware triggers disarmed until charger connects or screen resumes.
            disarmHardwareTrigger();
            return;
        }
        disarmHardwareTrigger();
        verifyUncoveredAndWake();
    }

    private final BroadcastReceiver screenReceiver =
            new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (intent == null || intent.getAction() == null) return;
                    String action = intent.getAction();
                    if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                        if (!shouldStayActiveNow()) {
                            disarmHardwareTrigger();
                            cancelProximityCheck();
                            syncFromPrefs(MotionWakeService.this, true);
                            stopSelf();
                            return;
                        }
                        if (enabled) {
                            ignoreTriggersBeforeMs =
                                    SystemClock.elapsedRealtime() + SETTLE_AFTER_SCREEN_OFF_MS;
                            armHardwareTriggerIfEligible();
                        }
                    } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                        disarmHardwareTrigger();
                        cancelProximityCheck();
                        cancelCooldownAlarm(MotionWakeService.this);
                    } else if (Intent.ACTION_POWER_CONNECTED.equals(action)) {
                        if (!shouldStayActiveNow()) {
                            disarmHardwareTrigger();
                            stopSelf();
                            return;
                        }
                        if (enabled && isScreenOff()) {
                            armHardwareTriggerIfEligible();
                        }
                    } else if (Intent.ACTION_POWER_DISCONNECTED.equals(action)) {
                        if (!shouldStayActiveNow()) {
                            disarmHardwareTrigger();
                            cancelProximityCheck();
                            syncFromPrefs(MotionWakeService.this, true);
                            stopSelf();
                            return;
                        }
                        if (isCriticalBatteryUnplugged()) {
                            disarmHardwareTrigger();
                        }
                    }
                }
            };

    public static WakeTriggerType resolveWakeTriggerType(Context context) {
        SensorManager sm = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        return resolveWakeTriggerType(sm);
    }

    private static WakeTriggerType resolveWakeTriggerType(SensorManager sm) {
        if (sm == null) return WakeTriggerType.NONE;
        if (resolveTiltDetectorSensor(sm) != null) {
            return WakeTriggerType.PICKUP;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            Sensor pickup = sm.getDefaultSensor(TYPE_PICK_UP_GESTURE, true);
            if (pickup != null && pickup.getReportingMode() == Sensor.REPORTING_MODE_ONE_SHOT) {
                return WakeTriggerType.PICKUP;
            }
        }
        Sensor significant = sm.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        if (significant != null
                && (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP
                        || significant.getReportingMode() == Sensor.REPORTING_MODE_ONE_SHOT)) {
            return WakeTriggerType.SIGNIFICANT_MOTION;
        }
        return WakeTriggerType.NONE;
    }

    public static boolean isHardwareWakeTriggerAvailable(Context context) {
        return resolveWakeTriggerType(context) != WakeTriggerType.NONE;
    }

    private static Sensor resolveTiltDetectorSensor(SensorManager sm) {
        if (sm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return null;
        Sensor tilt = sm.getDefaultSensor(TYPE_TILT_DETECTOR, true);
        if (tilt != null
                && tilt.isWakeUpSensor()
                && tilt.getReportingMode() != Sensor.REPORTING_MODE_ONE_SHOT) {
            return tilt;
        }
        return null;
    }

    private static Sensor resolveWakeTriggerSensor(SensorManager sm) {
        if (sm == null) return null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            Sensor pickup = sm.getDefaultSensor(TYPE_PICK_UP_GESTURE, true);
            if (pickup != null && pickup.getReportingMode() == Sensor.REPORTING_MODE_ONE_SHOT) {
                return pickup;
            }
        }
        Sensor significant = sm.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        if (significant != null
                && (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP
                        || significant.getReportingMode() == Sensor.REPORTING_MODE_ONE_SHOT)) {
            return significant;
        }
        return null;
    }

    /**
     * Consumes a pending motion-wake handoff flag set before {@code ACQUIRE_CAUSES_WAKEUP} so
     * {@link MainActivity#onResume()} reliably knows it was motion-woken even before {@code
     * onNewIntent()} runs (or if Android 10+ BAL suppresses {@code startActivity()}).
     */
    public static boolean consumePendingMotionWake(Context context) {
        long now = SystemClock.elapsedRealtime();
        long inMem = pendingMotionWakeElapsedMs;
        pendingMotionWakeElapsedMs = 0L;

        SharedPreferences prefs =
                context.getApplicationContext()
                        .getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE);
        long persisted = prefs.getLong(MotionWakeController.KEY_LAST_MOTION_WAKE_ELAPSED_MS, 0L);
        if (persisted != 0L) {
            prefs.edit().putLong(MotionWakeController.KEY_LAST_MOTION_WAKE_ELAPSED_MS, 0L).apply();
        }
        return MotionSchedulePolicy.isRecentMotionWake(inMem, now, PENDING_MOTION_WAKE_WINDOW_MS)
                || MotionSchedulePolicy.isRecentMotionWake(
                        persisted, now, PENDING_MOTION_WAKE_WINDOW_MS);
    }

    /** Releases the short wake-screen lock early once {@link MainActivity} applies wake preload. */
    public static void releaseScreenWakeLockEarly() {
        synchronized (WAKE_LOCK_MONITOR) {
            if (activeScreenWakeLock != null) {
                if (activeScreenWakeLock.isHeld()) {
                    activeScreenWakeLock.release();
                }
                activeScreenWakeLock = null;
            }
        }
    }

    public static void syncFromPrefs(Context context, boolean forceRefresh) {
        Context app = context.getApplicationContext();
        SharedPreferences prefs =
                app.getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE);

        MotionWakeController.StandbyMode standbyMode =
                MotionWakeController.StandbyMode.fromKey(
                        prefs.getString(
                                MotionWakeController.KEY_STANDBY_MODE,
                                MotionWakeController.StandbyMode.POWER_SAVER.key));
        MotionSchedulePolicy.MotionWakeSchedule schedule = readSchedule(prefs);
        int quietStart =
                prefs.getInt(
                        MotionWakeController.KEY_QUIET_START_MINUTES,
                        MotionSchedulePolicy.DEFAULT_QUIET_START_MINUTES);
        int quietEnd =
                prefs.getInt(
                        MotionWakeController.KEY_QUIET_END_MINUTES,
                        MotionSchedulePolicy.DEFAULT_QUIET_END_MINUTES);
        boolean quietWhileCharging =
                prefs.getBoolean(MotionWakeController.KEY_QUIET_HOURS_WHILE_CHARGING, true);

        boolean hardwareAvailable = isHardwareWakeTriggerAvailable(app);
        boolean isSystemStandby = standbyMode == MotionWakeController.StandbyMode.SYSTEM;
        boolean inQuietHours =
                MotionSchedulePolicy.isInQuietHours(
                        System.currentTimeMillis(), TimeZone.getDefault(), quietStart, quietEnd);
        boolean isCharging = isDeviceCharging(app);

        // Schedule zero-wakelock boundary alarm only when daytime schedule can transition.
        if (hardwareAvailable
                && !isSystemStandby
                && schedule == MotionSchedulePolicy.MotionWakeSchedule.DAYTIME) {
            scheduleBoundaryAlarm(app, quietStart, quietEnd);
        } else {
            cancelBoundaryAlarm(app);
        }

        boolean shouldRun =
                hardwareAvailable
                        && MotionSchedulePolicy.shouldKeepWakeServiceActive(
                                schedule,
                                isSystemStandby,
                                inQuietHours,
                                isCharging,
                                quietWhileCharging);

        Intent intent = new Intent(app, MotionWakeService.class);
        if (!shouldRun) {
            cancelCooldownAlarm(app);
            if (serviceRunning) {
                app.stopService(intent);
            }
            return;
        }

        if (serviceRunning && !forceRefresh) {
            return;
        }

        try {
            ContextCompat.startForegroundService(app, intent);
        } catch (RuntimeException ignored) {
            // Covers Android 12+ ForegroundServiceStartNotAllowedException & SecurityException;
            // arms cleanly on next MainActivity.onResume().
        }
    }

    static void onCooldownAlarmFired(Context context) {
        MotionWakeService instance = runningInstance;
        if (instance != null) {
            instance.handler.post(
                    () -> {
                        if (instance.enabled
                                && instance.isScreenOff()
                                && instance.shouldStayActiveNow()) {
                            instance.armHardwareTriggerIfEligible();
                        }
                    });
        } else {
            syncFromPrefs(context, true);
        }
    }

    private static MotionSchedulePolicy.MotionWakeSchedule readSchedule(SharedPreferences prefs) {
        String raw = prefs.getString(MotionWakeController.KEY_MOTION_WAKE_SCHEDULE, null);
        if (raw != null) {
            return MotionSchedulePolicy.MotionWakeSchedule.fromKey(raw);
        }
        int configVersion = prefs.getInt(MotionWakeController.KEY_CONFIG_VERSION, 1);
        boolean legacyEnabled =
                configVersion >= 3
                        ? prefs.getBoolean(MotionWakeController.KEY_MOTION_WAKE_ENABLED, true)
                        : true;
        return legacyEnabled
                ? MotionSchedulePolicy.MotionWakeSchedule.DAYTIME
                : MotionSchedulePolicy.MotionWakeSchedule.OFF;
    }

    private static boolean isDeviceCharging(Context context) {
        Intent battery =
                context.getApplicationContext()
                        .registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (battery == null) return false;
        return battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }

    private static PendingIntent boundaryPendingIntent(Context context) {
        Intent intent = new Intent(context, MotionScheduleReceiver.class);
        intent.setAction(MotionScheduleReceiver.ACTION_SCHEDULE_BOUNDARY);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, ALARM_REQUEST_BOUNDARY, intent, flags);
    }

    private static PendingIntent cooldownPendingIntent(Context context) {
        Intent intent = new Intent(context, MotionScheduleReceiver.class);
        intent.setAction(MotionScheduleReceiver.ACTION_COOLDOWN_EXPIRED);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, ALARM_REQUEST_COOLDOWN, intent, flags);
    }

    private static void scheduleBoundaryAlarm(Context context, int quietStart, int quietEnd) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long nextMs =
                MotionSchedulePolicy.nextBoundaryEpochMs(
                        System.currentTimeMillis(), TimeZone.getDefault(), quietStart, quietEnd);
        if (nextMs <= 0L) {
            cancelBoundaryAlarm(context);
            return;
        }
        PendingIntent pi = boundaryPendingIntent(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextMs, pi);
        } else {
            am.set(AlarmManager.RTC_WAKEUP, nextMs, pi);
        }
    }

    private static void cancelBoundaryAlarm(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            am.cancel(boundaryPendingIntent(context));
        }
    }

    private static void scheduleCooldownAlarm(Context context, long triggerElapsedMs) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = cooldownPendingIntent(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerElapsedMs, pi);
        } else {
            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerElapsedMs, pi);
        }
    }

    private static void cancelCooldownAlarm(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            am.cancel(cooldownPendingIntent(context));
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        serviceRunning = true;
        runningInstance = this;
        powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        wakeTriggerSensor = resolveWakeTriggerSensor(sensorManager);
        tiltDetectorSensor = resolveTiltDetectorSensor(sensorManager);
        wakeTriggerType = resolveWakeTriggerType(sensorManager);
        proximitySensor =
                sensorManager != null ? sensorManager.getDefaultSensor(Sensor.TYPE_PROXIMITY) : null;

        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_POWER_CONNECTED);
        filter.addAction(Intent.ACTION_POWER_DISCONNECTED);
        ContextCompat.registerReceiver(
                this, screenReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        receiverRegistered = true;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForegroundNotification();

        enabled = shouldStayActiveNow();
        if (!enabled || (wakeTriggerSensor == null && tiltDetectorSensor == null)) {
            disarmHardwareTrigger();
            cancelProximityCheck();
            cancelCooldownAlarm(this);
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }

        SharedPreferences prefs =
                getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE);
        if (readSchedule(prefs) == MotionSchedulePolicy.MotionWakeSchedule.DAYTIME) {
            scheduleBoundaryAlarm(
                    this,
                    prefs.getInt(
                            MotionWakeController.KEY_QUIET_START_MINUTES,
                            MotionSchedulePolicy.DEFAULT_QUIET_START_MINUTES),
                    prefs.getInt(
                            MotionWakeController.KEY_QUIET_END_MINUTES,
                            MotionSchedulePolicy.DEFAULT_QUIET_END_MINUTES));
        }

        if (isScreenOff()) {
            ignoreTriggersBeforeMs = SystemClock.elapsedRealtime() + SETTLE_AFTER_SCREEN_OFF_MS;
            armHardwareTriggerIfEligible();
        } else {
            disarmHardwareTrigger();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        enabled = false;
        serviceRunning = false;
        if (runningInstance == this) {
            runningInstance = null;
        }
        disarmHardwareTrigger();
        cancelProximityCheck();
        cancelCooldownAlarm(this);
        if (receiverRegistered) {
            try {
                unregisterReceiver(screenReceiver);
            } catch (IllegalArgumentException ignored) {
                // Already unregistered.
            }
            receiverRegistered = false;
        }
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private boolean shouldStayActiveNow() {
        SharedPreferences prefs =
                getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE);
        MotionWakeController.StandbyMode standbyMode =
                MotionWakeController.StandbyMode.fromKey(
                        prefs.getString(
                                MotionWakeController.KEY_STANDBY_MODE,
                                MotionWakeController.StandbyMode.POWER_SAVER.key));
        MotionSchedulePolicy.MotionWakeSchedule schedule = readSchedule(prefs);
        int quietStart =
                prefs.getInt(
                        MotionWakeController.KEY_QUIET_START_MINUTES,
                        MotionSchedulePolicy.DEFAULT_QUIET_START_MINUTES);
        int quietEnd =
                prefs.getInt(
                        MotionWakeController.KEY_QUIET_END_MINUTES,
                        MotionSchedulePolicy.DEFAULT_QUIET_END_MINUTES);
        boolean quietWhileCharging =
                prefs.getBoolean(MotionWakeController.KEY_QUIET_HOURS_WHILE_CHARGING, true);
        boolean inQuietHours =
                MotionSchedulePolicy.isInQuietHours(
                        System.currentTimeMillis(), TimeZone.getDefault(), quietStart, quietEnd);
        return MotionSchedulePolicy.shouldKeepWakeServiceActive(
                schedule,
                standbyMode == MotionWakeController.StandbyMode.SYSTEM,
                inQuietHours,
                isDeviceCharging(this),
                quietWhileCharging);
    }

    private void startForegroundNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel =
                        new NotificationChannel(
                                CHANNEL_ID, "Smart motion wake", NotificationManager.IMPORTANCE_MIN);
                channel.setDescription(
                        "Uses low-power hardware pickup trigger to wake Nur while in deep sleep.");
                channel.setShowBadge(false);
                channel.enableLights(false);
                channel.enableVibration(false);
                channel.setSound(null, null);
                nm.createNotificationChannel(channel);
            }
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        String subtitle =
                wakeTriggerType == WakeTriggerType.PICKUP
                        ? "Daytime pickup active · Deep sleep enabled"
                        : "Daytime motion trigger active · Deep sleep enabled";

        Notification notification =
                new NotificationCompat.Builder(this, CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_stat_nur)
                        .setContentTitle("Nur smart wake")
                        .setContentText(subtitle)
                        .setContentIntent(contentIntent)
                        .setOngoing(true)
                        .setSilent(true)
                        .setPriority(NotificationCompat.PRIORITY_MIN)
                        .setCategory(NotificationCompat.CATEGORY_SERVICE)
                        .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private long getRemainingCooldownMs(long nowElapsedMs) {
        SharedPreferences prefs =
                getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE);
        long until = prefs.getLong(MotionWakeController.KEY_MOTION_COOLDOWN_UNTIL_MS, 0L);
        long remaining = MotionSchedulePolicy.remainingCooldownMs(until, nowElapsedMs);
        if (until > 0L && remaining == 0L) {
            prefs.edit().putLong(MotionWakeController.KEY_MOTION_COOLDOWN_UNTIL_MS, 0L).apply();
        }
        return remaining;
    }

    private boolean isCriticalBatteryUnplugged() {
        Intent battery = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (battery == null) return false;
        int plugged = battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        if (plugged != 0) return false;
        int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        if (level < 0 || scale <= 0) return false;
        int pct = Math.round((level * 100f) / scale);
        return pct <= CRITICAL_BATTERY_PCT;
    }

    private void armHardwareTriggerIfEligible() {
        if (!enabled || !isScreenOff() || !shouldStayActiveNow()) return;
        if (isCriticalBatteryUnplugged()) {
            disarmHardwareTrigger();
            return;
        }
        long now = SystemClock.elapsedRealtime();
        long remainingCooldown = getRemainingCooldownMs(now);
        if (remainingCooldown > 0L) {
            disarmHardwareTrigger();
            scheduleCooldownAlarm(this, now + remainingCooldown);
            return;
        }
        armHardwareTrigger();
    }

    private void armHardwareTrigger() {
        if (sensorManager == null || !enabled) return;
        armOneShotTrigger();
        armTiltTrigger();
    }

    private void armOneShotTrigger() {
        if (triggerArmed || sensorManager == null || wakeTriggerSensor == null || !enabled) return;
        triggerArmed = sensorManager.requestTriggerSensor(triggerListener, wakeTriggerSensor);
    }

    private void armTiltTrigger() {
        if (tiltArmed || sensorManager == null || tiltDetectorSensor == null || !enabled) return;
        handler.removeCallbacks(armTiltRunnable);
        releaseTiltSettleWakeLock();
        long settleRemaining =
                Math.min(
                        TILT_ARM_DELAY_MS,
                        Math.max(0L, ignoreTriggersBeforeMs - SystemClock.elapsedRealtime()));
        if (settleRemaining <= 0L) {
            registerTiltTriggerNow();
            return;
        }
        if (powerManager != null) {
            tiltSettleWakeLock =
                    powerManager.newWakeLock(
                            PowerManager.PARTIAL_WAKE_LOCK, "nur:tilt_settle_arm");
            tiltSettleWakeLock.setReferenceCounted(false);
            tiltSettleWakeLock.acquire(settleRemaining + 400L);
        }
        handler.postDelayed(armTiltRunnable, settleRemaining);
    }

    private void registerTiltTriggerNow() {
        if (tiltArmed || sensorManager == null || tiltDetectorSensor == null || !enabled) return;
        tiltArmed =
                sensorManager.registerListener(
                        tiltListener,
                        tiltDetectorSensor,
                        SensorManager.SENSOR_DELAY_NORMAL,
                        handler);
    }

    private void releaseTiltSettleWakeLock() {
        if (tiltSettleWakeLock != null) {
            if (tiltSettleWakeLock.isHeld()) {
                tiltSettleWakeLock.release();
            }
            tiltSettleWakeLock = null;
        }
    }

    private void disarmHardwareTrigger() {
        handler.removeCallbacks(armTiltRunnable);
        releaseTiltSettleWakeLock();
        if (triggerArmed && sensorManager != null && wakeTriggerSensor != null) {
            sensorManager.cancelTriggerSensor(triggerListener, wakeTriggerSensor);
            triggerArmed = false;
        }
        if (tiltArmed && sensorManager != null) {
            sensorManager.unregisterListener(tiltListener);
            tiltArmed = false;
        }
    }

    private void verifyUncoveredAndWake() {
        if (sensorManager == null || proximitySensor == null) {
            wakeDeviceGently();
            return;
        }
        cancelProximityCheck();
        proximityCheckPending = true;
        if (powerManager != null) {
            proximityCheckWakeLock =
                    powerManager.newWakeLock(
                            PowerManager.PARTIAL_WAKE_LOCK, "nur:pickup_proximity_check");
            proximityCheckWakeLock.setReferenceCounted(false);
            proximityCheckWakeLock.acquire(PROXIMITY_CHECK_TIMEOUT_MS + 200L);
        }
        boolean registered =
                sensorManager.registerListener(
                        proximityListener,
                        proximitySensor,
                        SensorManager.SENSOR_DELAY_FASTEST,
                        handler);
        if (!registered) {
            cancelProximityCheck();
            wakeDeviceGently();
            return;
        }
        handler.postDelayed(proximityTimeoutRunnable, PROXIMITY_CHECK_TIMEOUT_MS);
    }

    private void cancelProximityCheck() {
        handler.removeCallbacks(proximityTimeoutRunnable);
        if (proximityCheckPending && sensorManager != null) {
            sensorManager.unregisterListener(proximityListener);
        }
        proximityCheckPending = false;
        if (proximityCheckWakeLock != null) {
            if (proximityCheckWakeLock.isHeld()) {
                proximityCheckWakeLock.release();
            }
            proximityCheckWakeLock = null;
        }
    }

    private boolean isScreenOff() {
        return powerManager != null && !powerManager.isInteractive();
    }

    @SuppressWarnings("deprecation")
    private void wakeDeviceGently() {
        disarmHardwareTrigger();
        cancelProximityCheck();
        cancelCooldownAlarm(this);

        // Record motion-wake timestamp BEFORE turning the screen on so MainActivity.onResume()
        // preserves false-wake backoff even before onNewIntent() arrives (or if BAL drops launch).
        long wakeElapsed = SystemClock.elapsedRealtime();
        pendingMotionWakeElapsedMs = wakeElapsed;
        getSharedPreferences(MotionWakeController.PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putLong(MotionWakeController.KEY_LAST_MOTION_WAKE_ELAPSED_MS, wakeElapsed)
                .apply();

        if (powerManager != null) {
            // Wake cleanly into full interactive brightness (with ON_AFTER_RELEASE refreshing user
            // activity so the display never slips back to sleep while MainActivity resumes;
            // onPause() already restored glare-free preload brightness on the window).
            PowerManager.WakeLock screenWake =
                    powerManager.newWakeLock(
                            PowerManager.SCREEN_BRIGHT_WAKE_LOCK
                                    | PowerManager.ACQUIRE_CAUSES_WAKEUP
                                    | PowerManager.ON_AFTER_RELEASE,
                            "nur:pickup_wake_screen");
            screenWake.setReferenceCounted(false);
            synchronized (WAKE_LOCK_MONITOR) {
                if (activeScreenWakeLock != null && activeScreenWakeLock.isHeld()) {
                    activeScreenWakeLock.release();
                }
                activeScreenWakeLock = screenWake;
            }
            screenWake.acquire(WAKE_SCREEN_TIMEOUT_MS);
            handler.postDelayed(
                    () -> {
                        synchronized (WAKE_LOCK_MONITOR) {
                            if (activeScreenWakeLock == screenWake) {
                                activeScreenWakeLock = null;
                            }
                            if (screenWake.isHeld()) {
                                screenWake.release();
                            }
                        }
                    },
                    WAKE_SCREEN_HOLD_MS);
        }

        Intent launch = new Intent(this, MainActivity.class);
        launch.putExtra(EXTRA_WAKE_REASON, WAKE_REASON_MOTION);
        launch.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try {
            startActivity(launch);
        } catch (RuntimeException ignored) {
            // Turning the screen on already resumes MainActivity when Nur is the active launcher.
        }
    }
}
