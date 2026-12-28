package app.nur.home;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import androidx.core.content.ContextCompat;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Unified power, smart-standby, scheduled motion-wake, and ambient-light coordinator for Nur.
 *
 * <p>Key power &amp; UX behaviors:
 * <ul>
 *   <li><strong>Immediate Deep-Sleep handoff on battery:</strong> Drops {@code FLAG_KEEP_SCREEN_ON}
 *       immediately on standby ({@code WARM_STANDBY_ON_BATTERY_MS = 0}), optionally locks hardware
 *       screen immediately via Device Admin ({@code instantSleepEnabled}), and otherwise keeps the
 *       software accelerometer active only across Android's natural {@code SCREEN_OFF_TIMEOUT} tail
 *       during active hours so there is neither wasted awake time nor a motion-wake dead zone.</li>
 *   <li><strong>Night quiet hours (button-only):</strong> Defaults to {@code 22:00–07:00} (honored
 *       even on a bedside charger by default), stopping {@link MotionWakeService} and disabling
 *       motion wake overnight via zero-wakelock {@link android.app.AlarmManager} boundaries.</li>
 *   <li><strong>Reboot-safe false-wake backoff:</strong> Motion-woken peeks time out in 10 s
 *       without pre-dim. Untouched wakes escalate cooldowns (10 s → 30 s → 5 min) cleanly across
 *       Deep Sleep and reset immediately on touch or charger connect.</li>
 *   <li><strong>Gated ambient light &amp; wake preload:</strong> Passes brightness mode/trim/manual
 *       settings and {@code autoThemeEnabled} to {@link AmbientLightController}, and restores a
 *       glare-free wake preload strictly in {@link #onPause()} so {@code 0.01f} never leaks across
 *       Deep Sleep.</li>
 * </ul>
 */
public final class MotionWakeController {
    static final String PREFS_NAME = "nur_motion_wake";
    static final String KEY_CONFIG_VERSION = "config_version";
    static final int CURRENT_CONFIG_VERSION = 4;

    static final String KEY_STANDBY_MODE = "standby_mode";
    static final String KEY_TIMEOUT_SECONDS = "timeout_seconds";
    static final String KEY_KEEP_TAP_WHILE_CHARGING = "keep_tap_while_charging";
    static final String KEY_MOTION_WAKE_ENABLED = "motion_wake_enabled";
    static final String KEY_MOTION_WAKE_SCHEDULE = "motion_wake_schedule";
    static final String KEY_QUIET_START_MINUTES = "quiet_start_minutes";
    static final String KEY_QUIET_END_MINUTES = "quiet_end_minutes";
    static final String KEY_QUIET_HOURS_WHILE_CHARGING = "quiet_hours_while_charging";
    static final String KEY_SENSITIVITY = "sensitivity";
    static final String KEY_ADAPTIVE_BRIGHTNESS = "adaptive_brightness";
    static final String KEY_BRIGHTNESS_MODE = "brightness_mode";
    static final String KEY_BRIGHTNESS_LEVEL = "brightness_level";
    static final String KEY_BRIGHTNESS_OFFSET = "brightness_offset";
    static final String KEY_MANUAL_BRIGHTNESS = "manual_brightness";
    static final String KEY_AUTO_THEME_ENABLED = "auto_theme_enabled";
    static final String KEY_INSTANT_SLEEP_ENABLED = "instant_sleep_enabled";
    static final String KEY_MOTION_COOLDOWN_UNTIL_MS = "motion_cooldown_until_ms";
    static final String KEY_CONSECUTIVE_FALSE_WAKES = "consecutive_false_wakes";
    static final String KEY_LAST_MOTION_WAKE_ELAPSED_MS = "last_motion_wake_elapsed_ms";

    static final int DEFAULT_TIMEOUT_SECONDS = 20;
    static final int MOTION_WAKE_MAX_TIMEOUT_SECONDS = 10;
    static final int MIN_TIMEOUT_SECONDS = 10;
    static final int MAX_TIMEOUT_SECONDS = 3600;

    // Zero extra warm-standby hold on battery: drop FLAG_KEEP_SCREEN_ON immediately on standby.
    private static final long WARM_STANDBY_ON_BATTERY_MS = 0L;
    private static final int LOW_BATTERY_PCT = 20;
    private static final int CRITICAL_BATTERY_PCT = 10;

    private static final float STANDBY_BRIGHTNESS = 0.01f;
    private static final long PRE_DIM_DURATION_MS = AmbientLightEngine.PRE_DIM_DEFAULT_DURATION_MS;
    private static final long FADE_IN_MS = 350L;
    private static final long FADE_OUT_MS = 180L;
    private static final long WEBVIEW_PAUSE_DELAY_MS = 450L;

    public enum StandbyMode {
        POWER_SAVER("power_saver"),
        TAP_TO_WAKE("tap_to_wake"),
        SYSTEM("system");

        public final String key;

        StandbyMode(String key) {
            this.key = key;
        }

        public static StandbyMode fromKey(String key) {
            if (key == null) return POWER_SAVER;
            switch (key.trim().toLowerCase(Locale.US)) {
                case "tap_to_wake":
                    return TAP_TO_WAKE;
                case "system":
                    return SYSTEM;
                default:
                    return POWER_SAVER;
            }
        }
    }

    public interface EventSink {
        void onAmbientThemeChanged(String theme, float lux, String condition);

        void onStandbyStateChanged(boolean standby, boolean charging);
    }

    public static final class Config {
        public final StandbyMode standbyMode;
        public final int timeoutSeconds;
        public final boolean keepTapWhileCharging;
        public final boolean motionWakeEnabled;
        public final MotionSchedulePolicy.MotionWakeSchedule motionWakeSchedule;
        public final int quietStartMinutes;
        public final int quietEndMinutes;
        public final boolean quietHoursWhileCharging;
        public final boolean inQuietHours;
        public final MotionWakeService.WakeTriggerType wakeTriggerType;
        public final MotionDetector.Sensitivity sensitivity;
        public final AmbientLightEngine.BrightnessMode brightnessMode;
        public final boolean adaptiveBrightness;
        public final AmbientLightEngine.BrightnessLevel brightnessLevel;
        public final int brightnessOffset;
        public final int manualBrightness;
        public final int screenBrightness;
        public final boolean autoThemeEnabled;
        public final boolean instantSleepEnabled;
        public final boolean deviceAdminActive;
        public final boolean inStandby;
        public final boolean lightSensorAvailable;
        public final boolean motionSensorAvailable;
        public final boolean hardwareWakeTriggerAvailable;
        public final boolean isCharging;
        public final int batteryLevel;
        public final int systemScreenTimeoutMs;
        public final float ambientLux;
        public final String ambientCondition;
        public final String ambientTheme;

        Config(
                StandbyMode standbyMode,
                int timeoutSeconds,
                boolean keepTapWhileCharging,
                boolean motionWakeEnabled,
                MotionSchedulePolicy.MotionWakeSchedule motionWakeSchedule,
                int quietStartMinutes,
                int quietEndMinutes,
                boolean quietHoursWhileCharging,
                boolean inQuietHours,
                MotionWakeService.WakeTriggerType wakeTriggerType,
                MotionDetector.Sensitivity sensitivity,
                AmbientLightEngine.BrightnessMode brightnessMode,
                boolean adaptiveBrightness,
                AmbientLightEngine.BrightnessLevel brightnessLevel,
                int brightnessOffset,
                int manualBrightness,
                int screenBrightness,
                boolean autoThemeEnabled,
                boolean instantSleepEnabled,
                boolean deviceAdminActive,
                boolean inStandby,
                boolean lightSensorAvailable,
                boolean motionSensorAvailable,
                boolean hardwareWakeTriggerAvailable,
                boolean isCharging,
                int batteryLevel,
                int systemScreenTimeoutMs,
                float ambientLux,
                String ambientCondition,
                String ambientTheme) {
            this.standbyMode = standbyMode;
            this.timeoutSeconds = timeoutSeconds;
            this.keepTapWhileCharging = keepTapWhileCharging;
            this.motionWakeEnabled = motionWakeEnabled;
            this.motionWakeSchedule = motionWakeSchedule;
            this.quietStartMinutes = quietStartMinutes;
            this.quietEndMinutes = quietEndMinutes;
            this.quietHoursWhileCharging = quietHoursWhileCharging;
            this.inQuietHours = inQuietHours;
            this.wakeTriggerType = wakeTriggerType;
            this.sensitivity = sensitivity;
            this.brightnessMode = brightnessMode;
            this.adaptiveBrightness = adaptiveBrightness;
            this.brightnessLevel = brightnessLevel;
            this.brightnessOffset = brightnessOffset;
            this.manualBrightness = manualBrightness;
            this.screenBrightness = screenBrightness;
            this.autoThemeEnabled = autoThemeEnabled;
            this.instantSleepEnabled = instantSleepEnabled;
            this.deviceAdminActive = deviceAdminActive;
            this.inStandby = inStandby;
            this.lightSensorAvailable = lightSensorAvailable;
            this.motionSensorAvailable = motionSensorAvailable;
            this.hardwareWakeTriggerAvailable = hardwareWakeTriggerAvailable;
            this.isCharging = isCharging;
            this.batteryLevel = batteryLevel;
            this.systemScreenTimeoutMs = systemScreenTimeoutMs;
            this.ambientLux = ambientLux;
            this.ambientCondition = ambientCondition;
            this.ambientTheme = ambientTheme;
        }
    }

    private final Activity activity;
    private final Runnable reapplyImmersive;
    private final Runnable pauseWebView;
    private final Runnable resumeWebView;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final SharedPreferences prefs;
    private final SensorManager sensorManager;
    private final Sensor accelerometer;
    private final MotionWakeService.WakeTriggerType wakeTriggerType;
    private final boolean hardwareWakeTriggerAvailable;
    private final MotionDetector detector;
    private final AmbientLightController ambientLight;

    private EventSink eventSink;
    private View standbyOverlay;

    private StandbyMode standbyMode;
    private int timeoutSeconds;
    private boolean keepTapWhileCharging;
    private MotionSchedulePolicy.MotionWakeSchedule motionWakeSchedule;
    private int quietStartMinutes;
    private int quietEndMinutes;
    private boolean quietHoursWhileCharging;
    private AmbientLightEngine.BrightnessMode brightnessMode;
    private AmbientLightEngine.BrightnessLevel brightnessLevel;
    private int brightnessOffset;
    private int manualBrightness;
    private boolean autoThemeEnabled;
    private boolean instantSleepEnabled;

    private boolean resumed;
    private boolean inPreDim;
    private boolean inStandby;
    private boolean motionWoken;
    private boolean touchedSinceMotionWake;
    private int consecutiveFalseWakes;
    private boolean isCharging;
    private int batteryLevel = -1;
    private boolean sensorRegistered;
    private boolean powerReceiverRegistered;
    private boolean consumingWakeGesture;

    private final Runnable enterPreDimRunnable = this::enterPreDim;
    private final Runnable enterStandbyIdleRunnable = () -> enterStandby(false);
    private final Runnable enterStandbyExplicitRunnable = () -> enterStandby(true);
    private final Runnable pauseWebViewRunnable = this::pauseWebViewIfStandby;
    private final Runnable transitionToDeepSleepRunnable = () -> transitionToDeepSleep(false);
    private final Runnable armStandbyAccelRunnable = this::armStandbyAccelerometerIfEligible;

    private final BroadcastReceiver powerReceiver =
            new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (intent == null || intent.getAction() == null) return;
                    refreshBatteryStatus();
                    if (Intent.ACTION_POWER_CONNECTED.equals(intent.getAction())) {
                        isCharging = true;
                        resetFalseWakeBackoff();
                    } else if (Intent.ACTION_POWER_DISCONNECTED.equals(intent.getAction())) {
                        isCharging = false;
                    }
                    if (inStandby && standbyMode == StandbyMode.POWER_SAVER) {
                        applyStandbyPowerPolicy(false);
                    }
                    MotionWakeService.syncFromPrefs(activity, false);
                    notifyStandbyState(inStandby);
                }
            };

    private final SensorEventListener sensorListener =
            new SensorEventListener() {
                @Override
                public void onSensorChanged(SensorEvent event) {
                    if (!inStandby || !resumed || event.values == null || event.values.length < 3) {
                        return;
                    }
                    if (detector.onSample(
                            event.values[0], event.values[1], event.values[2], event.timestamp)) {
                        wake(true);
                    }
                }

                @Override
                public void onAccuracyChanged(Sensor sensor, int accuracy) {
                    // No-op.
                }
            };

    public MotionWakeController(
            Activity activity,
            Runnable reapplyImmersive,
            Runnable pauseWebView,
            Runnable resumeWebView) {
        this.activity = activity;
        this.reapplyImmersive = reapplyImmersive;
        this.pauseWebView = pauseWebView;
        this.resumeWebView = resumeWebView;
        this.prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        this.sensorManager = (SensorManager) activity.getSystemService(Context.SENSOR_SERVICE);
        this.accelerometer =
                sensorManager != null
                        ? sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
                        : null;
        this.wakeTriggerType = MotionWakeService.resolveWakeTriggerType(activity);
        this.hardwareWakeTriggerAvailable =
                wakeTriggerType != MotionWakeService.WakeTriggerType.NONE;

        migratePrefsIfNeeded();

        this.standbyMode =
                StandbyMode.fromKey(prefs.getString(KEY_STANDBY_MODE, StandbyMode.POWER_SAVER.key));
        this.timeoutSeconds =
                clampTimeout(prefs.getInt(KEY_TIMEOUT_SECONDS, DEFAULT_TIMEOUT_SECONDS));
        this.keepTapWhileCharging = prefs.getBoolean(KEY_KEEP_TAP_WHILE_CHARGING, true);
        this.motionWakeSchedule =
                MotionSchedulePolicy.MotionWakeSchedule.fromKey(
                        prefs.getString(
                                KEY_MOTION_WAKE_SCHEDULE,
                                prefs.getBoolean(KEY_MOTION_WAKE_ENABLED, true)
                                        ? MotionSchedulePolicy.MotionWakeSchedule.DAYTIME.key
                                        : MotionSchedulePolicy.MotionWakeSchedule.OFF.key));
        this.quietStartMinutes =
                MotionSchedulePolicy.clampMinutes(
                        prefs.getInt(
                                KEY_QUIET_START_MINUTES,
                                MotionSchedulePolicy.DEFAULT_QUIET_START_MINUTES));
        this.quietEndMinutes =
                MotionSchedulePolicy.clampMinutes(
                        prefs.getInt(
                                KEY_QUIET_END_MINUTES,
                                MotionSchedulePolicy.DEFAULT_QUIET_END_MINUTES));
        this.quietHoursWhileCharging = prefs.getBoolean(KEY_QUIET_HOURS_WHILE_CHARGING, true);
        MotionDetector.Sensitivity sensitivity =
                MotionDetector.Sensitivity.fromKey(
                        prefs.getString(KEY_SENSITIVITY, MotionDetector.Sensitivity.MEDIUM.key));
        String savedBrightnessMode = prefs.getString(KEY_BRIGHTNESS_MODE, null);
        this.brightnessMode =
                savedBrightnessMode != null
                        ? AmbientLightEngine.BrightnessMode.fromKey(savedBrightnessMode)
                        : AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(
                                prefs.getBoolean(KEY_ADAPTIVE_BRIGHTNESS, true));
        this.brightnessLevel =
                AmbientLightEngine.BrightnessLevel.fromKey(
                        prefs.getString(
                                KEY_BRIGHTNESS_LEVEL,
                                AmbientLightEngine.BrightnessLevel.BALANCED.key));
        this.brightnessOffset =
                AmbientLightEngine.clampOffsetPercent(prefs.getInt(KEY_BRIGHTNESS_OFFSET, 0));
        this.manualBrightness =
                AmbientLightEngine.clampManualPercent(
                        prefs.getInt(
                                KEY_MANUAL_BRIGHTNESS, AmbientLightEngine.DEFAULT_MANUAL_PERCENT));
        this.autoThemeEnabled = prefs.getBoolean(KEY_AUTO_THEME_ENABLED, true);
        this.instantSleepEnabled =
                prefs.getBoolean(KEY_INSTANT_SLEEP_ENABLED, false)
                        && NurDeviceAdminReceiver.isAdminActive(activity);

        this.consecutiveFalseWakes =
                Math.max(0, Math.min(prefs.getInt(KEY_CONSECUTIVE_FALSE_WAKES, 0), 5));
        this.detector = new MotionDetector(sensitivity);
        this.detector.setBackoffLevel(this.consecutiveFalseWakes);
        this.ambientLight =
                new AmbientLightController(
                        activity,
                        brightnessMode,
                        brightnessLevel,
                        brightnessOffset,
                        manualBrightness,
                        autoThemeEnabled);
        this.ambientLight.setThemeListener(
                (theme, lux, condition) -> {
                    if (eventSink != null) {
                        eventSink.onAmbientThemeChanged(theme, lux, condition);
                    }
                });
        refreshBatteryStatus();
    }

    private void migratePrefsIfNeeded() {
        int version = prefs.getInt(KEY_CONFIG_VERSION, 1);
        if (version >= CURRENT_CONFIG_VERSION) return;
        SharedPreferences.Editor editor =
                prefs.edit().putInt(KEY_CONFIG_VERSION, CURRENT_CONFIG_VERSION);
        if (version < 2) {
            editor.putString(KEY_STANDBY_MODE, StandbyMode.POWER_SAVER.key)
                    .putInt(KEY_TIMEOUT_SECONDS, DEFAULT_TIMEOUT_SECONDS)
                    .putBoolean(KEY_KEEP_TAP_WHILE_CHARGING, true)
                    .putString(KEY_SENSITIVITY, MotionDetector.Sensitivity.MEDIUM.key)
                    .putBoolean(KEY_ADAPTIVE_BRIGHTNESS, true)
                    .putString(
                            KEY_BRIGHTNESS_LEVEL, AmbientLightEngine.BrightnessLevel.BALANCED.key);
        }
        if (version < 3) {
            editor.putBoolean(KEY_MOTION_WAKE_ENABLED, true)
                    .putLong(KEY_MOTION_COOLDOWN_UNTIL_MS, 0L);
        }
        if (version < 4) {
            boolean legacyMotion = version < 3 || prefs.getBoolean(KEY_MOTION_WAKE_ENABLED, true);
            boolean legacyAdaptive = version < 2 || prefs.getBoolean(KEY_ADAPTIVE_BRIGHTNESS, true);
            editor.putString(
                            KEY_MOTION_WAKE_SCHEDULE,
                            legacyMotion
                                    ? MotionSchedulePolicy.MotionWakeSchedule.DAYTIME.key
                                    : MotionSchedulePolicy.MotionWakeSchedule.OFF.key)
                    .putBoolean(KEY_MOTION_WAKE_ENABLED, legacyMotion)
                    .putInt(
                            KEY_QUIET_START_MINUTES,
                            MotionSchedulePolicy.DEFAULT_QUIET_START_MINUTES)
                    .putInt(KEY_QUIET_END_MINUTES, MotionSchedulePolicy.DEFAULT_QUIET_END_MINUTES)
                    .putBoolean(KEY_QUIET_HOURS_WHILE_CHARGING, true)
                    .putString(
                            KEY_BRIGHTNESS_MODE,
                            AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(legacyAdaptive)
                                    .key)
                    .putInt(KEY_BRIGHTNESS_OFFSET, 0)
                    .putInt(KEY_MANUAL_BRIGHTNESS, AmbientLightEngine.DEFAULT_MANUAL_PERCENT)
                    .putBoolean(KEY_AUTO_THEME_ENABLED, true)
                    .putBoolean(KEY_INSTANT_SLEEP_ENABLED, false)
                    .putInt(KEY_CONSECUTIVE_FALSE_WAKES, 0)
                    .putLong(KEY_MOTION_COOLDOWN_UNTIL_MS, 0L)
                    .putLong(KEY_LAST_MOTION_WAKE_ELAPSED_MS, 0L);
        }
        editor.apply();
    }

    public void setEventSink(EventSink sink) {
        this.eventSink = sink;
    }

    boolean isInStandby() {
        return inStandby;
    }

    boolean isMotionWoken() {
        return motionWoken;
    }

    public void attach() {
        ViewGroup content = activity.findViewById(android.R.id.content);
        if (content != null && standbyOverlay == null) {
            View overlay = new View(activity);
            overlay.setBackgroundColor(Color.BLACK);
            overlay.setVisibility(View.GONE);
            overlay.setAlpha(0f);
            overlay.setClickable(true);
            overlay.setFocusable(true);
            overlay.setElevation(1000f);
            overlay.setContentDescription("Display in standby. Tap or pick up to wake.");
            content.addView(
                    overlay,
                    new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT));
            standbyOverlay = overlay;
        }
        ambientLight.applyWakePreloadBrightness();
        updateKeepScreenOnForAwake();
        MotionWakeService.syncFromPrefs(activity, true);
    }

    public Config getConfig() {
        refreshBatteryStatus();
        boolean adminActive = NurDeviceAdminReceiver.isAdminActive(activity);
        if (!adminActive && instantSleepEnabled) {
            instantSleepEnabled = false;
            prefs.edit().putBoolean(KEY_INSTANT_SLEEP_ENABLED, false).apply();
        }
        AmbientLightController.Snapshot snap = ambientLight.getSnapshot();
        boolean motionEnabled =
                motionWakeSchedule != MotionSchedulePolicy.MotionWakeSchedule.OFF;
        boolean adaptive = brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE;
        return new Config(
                standbyMode,
                timeoutSeconds,
                keepTapWhileCharging,
                motionEnabled,
                motionWakeSchedule,
                quietStartMinutes,
                quietEndMinutes,
                quietHoursWhileCharging,
                isInQuietHoursNow(),
                wakeTriggerType,
                detector.getSensitivity(),
                brightnessMode,
                adaptive,
                brightnessLevel,
                brightnessOffset,
                manualBrightness,
                snap.screenBrightnessPercent,
                autoThemeEnabled,
                instantSleepEnabled && adminActive,
                adminActive,
                inStandby,
                snap.sensorAvailable,
                accelerometer != null,
                hardwareWakeTriggerAvailable,
                isCharging,
                batteryLevel,
                querySystemScreenTimeoutMs(),
                snap.lux,
                snap.condition,
                snap.resolvedTheme);
    }

    public Config updateConfig(
            String nextStandbyMode,
            Boolean legacyEnabled,
            Integer nextTimeoutSeconds,
            Boolean nextKeepTapWhileCharging,
            String nextMotionWakeSchedule,
            Boolean nextMotionWakeEnabled,
            Integer nextQuietStartMinutes,
            Integer nextQuietEndMinutes,
            Boolean nextQuietHoursWhileCharging,
            String nextSensitivity,
            String nextBrightnessMode,
            Boolean nextAdaptiveBrightness,
            String nextBrightnessLevel,
            Integer nextBrightnessOffset,
            Integer nextManualBrightness,
            Boolean nextAutoThemeEnabled,
            Boolean nextInstantSleepEnabled) {
        if (nextStandbyMode != null) {
            standbyMode = StandbyMode.fromKey(nextStandbyMode);
        } else if (legacyEnabled != null) {
            standbyMode = legacyEnabled ? StandbyMode.POWER_SAVER : StandbyMode.SYSTEM;
        }
        if (nextTimeoutSeconds != null) {
            timeoutSeconds = clampTimeout(nextTimeoutSeconds);
        }
        if (nextKeepTapWhileCharging != null) {
            keepTapWhileCharging = nextKeepTapWhileCharging;
        }
        if (nextMotionWakeSchedule != null) {
            motionWakeSchedule =
                    MotionSchedulePolicy.MotionWakeSchedule.fromKey(nextMotionWakeSchedule);
            resetFalseWakeBackoff();
        } else if (nextMotionWakeEnabled != null) {
            if (!nextMotionWakeEnabled) {
                motionWakeSchedule = MotionSchedulePolicy.MotionWakeSchedule.OFF;
            } else if (motionWakeSchedule == MotionSchedulePolicy.MotionWakeSchedule.OFF) {
                motionWakeSchedule = MotionSchedulePolicy.MotionWakeSchedule.DAYTIME;
            }
            resetFalseWakeBackoff();
        }
        if (nextQuietStartMinutes != null) {
            quietStartMinutes = MotionSchedulePolicy.clampMinutes(nextQuietStartMinutes);
        }
        if (nextQuietEndMinutes != null) {
            quietEndMinutes = MotionSchedulePolicy.clampMinutes(nextQuietEndMinutes);
        }
        if (nextQuietHoursWhileCharging != null) {
            quietHoursWhileCharging = nextQuietHoursWhileCharging;
        }
        if (nextSensitivity != null) {
            detector.setSensitivity(MotionDetector.Sensitivity.fromKey(nextSensitivity));
            resetFalseWakeBackoff();
        }
        if (nextBrightnessMode != null) {
            brightnessMode = AmbientLightEngine.BrightnessMode.fromKey(nextBrightnessMode);
        } else if (nextAdaptiveBrightness != null) {
            brightnessMode =
                    AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(nextAdaptiveBrightness);
        }
        if (nextBrightnessLevel != null) {
            brightnessLevel = AmbientLightEngine.BrightnessLevel.fromKey(nextBrightnessLevel);
        }
        if (nextBrightnessOffset != null) {
            brightnessOffset = AmbientLightEngine.clampOffsetPercent(nextBrightnessOffset);
        }
        if (nextManualBrightness != null) {
            manualBrightness = AmbientLightEngine.clampManualPercent(nextManualBrightness);
        }
        if (nextAutoThemeEnabled != null) {
            autoThemeEnabled = nextAutoThemeEnabled;
        }
        if (nextInstantSleepEnabled != null) {
            instantSleepEnabled =
                    nextInstantSleepEnabled && NurDeviceAdminReceiver.isAdminActive(activity);
        }

        boolean motionEnabled =
                motionWakeSchedule != MotionSchedulePolicy.MotionWakeSchedule.OFF;
        boolean adaptive = brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE;

        prefs.edit()
                .putInt(KEY_CONFIG_VERSION, CURRENT_CONFIG_VERSION)
                .putString(KEY_STANDBY_MODE, standbyMode.key)
                .putInt(KEY_TIMEOUT_SECONDS, timeoutSeconds)
                .putBoolean(KEY_KEEP_TAP_WHILE_CHARGING, keepTapWhileCharging)
                .putString(KEY_MOTION_WAKE_SCHEDULE, motionWakeSchedule.key)
                .putBoolean(KEY_MOTION_WAKE_ENABLED, motionEnabled)
                .putInt(KEY_QUIET_START_MINUTES, quietStartMinutes)
                .putInt(KEY_QUIET_END_MINUTES, quietEndMinutes)
                .putBoolean(KEY_QUIET_HOURS_WHILE_CHARGING, quietHoursWhileCharging)
                .putString(KEY_SENSITIVITY, detector.getSensitivity().key)
                .putString(KEY_BRIGHTNESS_MODE, brightnessMode.key)
                .putBoolean(KEY_ADAPTIVE_BRIGHTNESS, adaptive)
                .putString(KEY_BRIGHTNESS_LEVEL, brightnessLevel.key)
                .putInt(KEY_BRIGHTNESS_OFFSET, brightnessOffset)
                .putInt(KEY_MANUAL_BRIGHTNESS, manualBrightness)
                .putBoolean(KEY_AUTO_THEME_ENABLED, autoThemeEnabled)
                .putBoolean(KEY_INSTANT_SLEEP_ENABLED, instantSleepEnabled)
                .apply();

        ambientLight.updateSettings(
                brightnessMode,
                brightnessLevel,
                brightnessOffset,
                manualBrightness,
                autoThemeEnabled);
        MotionWakeService.syncFromPrefs(activity, true);

        if (standbyMode == StandbyMode.SYSTEM) {
            if (inStandby || inPreDim) {
                wake(false);
            } else {
                cancelIdleTimers();
                setKeepScreenOn(false);
            }
        } else if (resumed && !inStandby) {
            if (inPreDim) {
                inPreDim = false;
                ambientLight.exitPreDim();
            }
            updateKeepScreenOnForAwake();
            scheduleIdleStandby();
        }
        return getConfig();
    }

    public void setInstantSleepEnabled(boolean enabled) {
        instantSleepEnabled = enabled && NurDeviceAdminReceiver.isAdminActive(activity);
        prefs.edit().putBoolean(KEY_INSTANT_SLEEP_ENABLED, instantSleepEnabled).apply();
    }

    public void enterStandbyNow(long delayMs) {
        if (!resumed) return;
        cancelIdleTimers();
        long safeDelay = Math.max(0L, Math.min(delayMs, 5000L));
        if (safeDelay == 0L) {
            enterStandby(true);
        } else {
            handler.postDelayed(enterStandbyExplicitRunnable, safeDelay);
        }
    }

    public void onResume(boolean fromMotionWake) {
        resumed = true;
        consumingWakeGesture = false;
        refreshBatteryStatus();
        registerPowerReceiver();
        MotionWakeService.syncFromPrefs(activity, false);

        exitStandbyImmediate();
        motionWoken = fromMotionWake;
        touchedSinceMotionWake = !fromMotionWake;
        if (!fromMotionWake) {
            resetFalseWakeBackoff();
        }
        updateKeepScreenOnForAwake();
        ambientLight.start(true);
        notifyStandbyState(false);
        if (standbyMode != StandbyMode.SYSTEM) {
            scheduleIdleStandby();
        }
    }

    public void onPause() {
        resumed = false;
        consumingWakeGesture = false;
        inPreDim = false;
        cancelIdleTimers();
        stopStandbyAccelerometer();
        ambientLight.stop();
        // Strictly restore glare-free wake preload on onPause() (never during transitionToDeepSleep)
        // so the window is never left stuck at 0.01f across Deep Sleep.
        ambientLight.restoreWakePreloadOnPause();
        unregisterPowerReceiver();

        boolean wasStandby = inStandby;
        inStandby = false;
        if (standbyOverlay != null) {
            standbyOverlay.animate().cancel();
            standbyOverlay.setAlpha(0f);
            standbyOverlay.setVisibility(View.GONE);
        }
        setKeepScreenOn(false);
        // Always signal standby=true on pause so JS immediately closes the HA WebSocket even on
        // physical power-button press or SYSTEM standby mode.
        if (!wasStandby) {
            notifyStandbyState(true);
        }
    }

    public void onDestroy() {
        resumed = false;
        cancelIdleTimers();
        stopStandbyAccelerometer();
        ambientLight.stop();
        unregisterPowerReceiver();
        if (standbyOverlay != null) {
            standbyOverlay.animate().cancel();
        }
    }

    /**
     * Intercepts touch events to swallow the wake tap cleanly, feed the ambient hand-shadow guard
     * even on the wake tap, confirm real user intent (resetting false-wake backoff), and reset the
     * idle timer.
     */
    public boolean onDispatchTouchEvent(MotionEvent ev) {
        int action = ev.getActionMasked();
        if (inStandby) {
            if (action == MotionEvent.ACTION_DOWN) {
                consumingWakeGesture = true;
                ambientLight.onUserTouch();
                wake(false);
            }
            return true;
        }
        if (consumingWakeGesture) {
            if (action == MotionEvent.ACTION_DOWN) {
                consumingWakeGesture = false;
            } else {
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                    consumingWakeGesture = false;
                }
                return true;
            }
        }

        if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_MOVE) {
            ambientLight.onUserTouch();
        }

        if (resumed) {
            if (motionWoken || consecutiveFalseWakes > 0) {
                motionWoken = false;
                touchedSinceMotionWake = true;
                resetFalseWakeBackoff();
            }
            if (inPreDim) {
                inPreDim = false;
                ambientLight.exitPreDim();
            }
            if (standbyMode != StandbyMode.SYSTEM) {
                scheduleIdleStandby();
            }
        }
        return false;
    }

    public boolean onDispatchKeyEvent(KeyEvent event) {
        if (inStandby) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                wake(false);
            }
            return true;
        }
        if (resumed) {
            if (motionWoken || consecutiveFalseWakes > 0) {
                motionWoken = false;
                touchedSinceMotionWake = true;
                resetFalseWakeBackoff();
            }
            if (inPreDim) {
                inPreDim = false;
                ambientLight.exitPreDim();
            }
            if (standbyMode != StandbyMode.SYSTEM) {
                scheduleIdleStandby();
            }
        }
        return false;
    }

    public void wake(boolean fromMotion) {
        cancelIdleTimers();
        stopStandbyAccelerometer();
        resumeWebView.run();

        boolean wasInStandby = inStandby;
        boolean wasInPreDim = inPreDim;
        inStandby = false;
        inPreDim = false;
        motionWoken = fromMotion;
        touchedSinceMotionWake = !fromMotion;
        if (!fromMotion) {
            resetFalseWakeBackoff();
        }

        if (wasInStandby) {
            ambientLight.applyWakePreloadBrightness();
        }

        if (standbyOverlay != null) {
            standbyOverlay.animate().cancel();
            if (wasInStandby && standbyOverlay.getVisibility() == View.VISIBLE) {
                standbyOverlay
                        .animate()
                        .alpha(0f)
                        .setDuration(FADE_OUT_MS)
                        .withEndAction(
                                () -> {
                                    if (!inStandby && standbyOverlay != null) {
                                        standbyOverlay.setVisibility(View.GONE);
                                    }
                                })
                        .start();
            } else {
                standbyOverlay.setAlpha(0f);
                standbyOverlay.setVisibility(View.GONE);
            }
        }

        if (resumed) {
            updateKeepScreenOnForAwake();
            if (wasInStandby) {
                ambientLight.start(true);
            } else if (wasInPreDim) {
                ambientLight.exitPreDim();
            }
            reapplyImmersive.run();
            notifyStandbyState(false);
            if (standbyMode != StandbyMode.SYSTEM) {
                scheduleIdleStandby();
            }
        }
    }

    private void enterPreDim() {
        if (!resumed || inStandby || inPreDim || standbyMode == StandbyMode.SYSTEM) return;
        inPreDim = true;
        ambientLight.enterPreDim();
        handler.removeCallbacks(enterStandbyIdleRunnable);
        handler.postDelayed(enterStandbyIdleRunnable, PRE_DIM_DURATION_MS);
    }

    private void enterStandby(boolean skipWarmWindow) {
        if (!resumed || inStandby) return;
        cancelIdleTimers();

        // Detect untouched motion wakes (false wakes) and apply adaptive backoff + quiet cooldown.
        boolean wasUntouchedMotionWake = motionWoken && !touchedSinceMotionWake;
        if (wasUntouchedMotionWake) {
            recordFalseWake();
        }

        inPreDim = false;
        inStandby = true;
        motionWoken = false;
        touchedSinceMotionWake = false;

        ambientLight.stop();
        notifyStandbyState(true);

        boolean immediateDeepSleep = skipWarmWindow || wasUntouchedMotionWake;
        Runnable finalizeStandby =
                () -> {
                    if (!inStandby || !resumed) return;
                    ambientLight.setStandbyBrightness(STANDBY_BRIGHTNESS);
                    reapplyImmersive.run();
                    applyStandbyPowerPolicy(immediateDeepSleep);
                };

        if (standbyOverlay != null) {
            standbyOverlay.animate().cancel();
            standbyOverlay.bringToFront();
            standbyOverlay.setVisibility(View.VISIBLE);
            standbyOverlay
                    .animate()
                    .alpha(1f)
                    .setDuration(FADE_IN_MS)
                    .withEndAction(finalizeStandby)
                    .start();
        } else {
            finalizeStandby.run();
        }

        handler.postDelayed(pauseWebViewRunnable, WEBVIEW_PAUSE_DELAY_MS);
    }

    /**
     * Applies standby power policy:
     * <ul>
     *   <li>{@code POWER_SAVER} on battery: drops {@code FLAG_KEEP_SCREEN_ON} immediately
     *       ({@code WARM_STANDBY_ON_BATTERY_MS = 0}), optionally locks hardware screen immediately
     *       via Device Admin ({@code instantSleepEnabled}), and otherwise keeps software
     *       accelerometer active only across Android's natural {@code SCREEN_OFF_TIMEOUT} tail
     *       during active hours so there is no dead zone before {@code ACTION_SCREEN_OFF}.</li>
     *   <li>{@code POWER_SAVER} while charging: keeps tap-to-wake active when {@code
     *       keepTapWhileCharging} is enabled, unless night quiet hours apply ({@code
     *       quietHoursWhileCharging}).</li>
     *   <li>{@code TAP_TO_WAKE}: keeps warm standby active (suppressing motion wake during quiet
     *       hours unless disabled).</li>
     * </ul>
     */
    private void applyStandbyPowerPolicy(boolean immediateDeepSleep) {
        handler.removeCallbacks(transitionToDeepSleepRunnable);
        handler.removeCallbacks(armStandbyAccelRunnable);
        refreshBatteryStatus();

        boolean inQuietHours = isInQuietHoursNow();
        boolean motionAllowedNow = isMotionWakeAllowedNow(inQuietHours);
        boolean useInstantLock =
                instantSleepEnabled && NurDeviceAdminReceiver.isAdminActive(activity);

        if (standbyMode == StandbyMode.SYSTEM) {
            transitionToDeepSleep(false);
            return;
        }

        if (standbyMode == StandbyMode.TAP_TO_WAKE) {
            if (immediateDeepSleep && useInstantLock) {
                transitionToDeepSleep(true);
                return;
            }
            setKeepScreenOn(true);
            if (motionAllowedNow) {
                scheduleStandbyAccelerometer();
            } else {
                stopStandbyAccelerometer();
            }
            return;
        }

        // POWER_SAVER mode:
        boolean nightBlockChargingStandby =
                motionWakeSchedule == MotionSchedulePolicy.MotionWakeSchedule.DAYTIME
                        && inQuietHours
                        && quietHoursWhileCharging;
        if (isCharging && keepTapWhileCharging && !nightBlockChargingStandby) {
            if (immediateDeepSleep) {
                transitionToDeepSleep(useInstantLock);
                return;
            }
            setKeepScreenOn(true);
            if (motionAllowedNow) {
                scheduleStandbyAccelerometer();
            } else {
                stopStandbyAccelerometer();
            }
            return;
        }

        // On battery (or bedside charger during quiet hours): enter Deep Sleep immediately.
        if (useInstantLock) {
            transitionToDeepSleep(true);
            return;
        }

        boolean lowBattery = !isCharging && batteryLevel >= 0 && batteryLevel <= LOW_BATTERY_PCT;
        if (WARM_STANDBY_ON_BATTERY_MS > 0L && !immediateDeepSleep && !lowBattery) {
            setKeepScreenOn(true);
            if (motionAllowedNow) {
                scheduleStandbyAccelerometer();
            } else {
                stopStandbyAccelerometer();
            }
            handler.postDelayed(transitionToDeepSleepRunnable, WARM_STANDBY_ON_BATTERY_MS);
            return;
        }

        // Drop FLAG_KEEP_SCREEN_ON immediately (0 s warm hold). Keep software accelerometer across
        // Android's natural SCREEN_OFF_TIMEOUT tail during daytime active hours until onPause()
        // unregisters it as ACTION_SCREEN_OFF hands off to MotionWakeService.
        setKeepScreenOn(false);
        if (!immediateDeepSleep && !lowBattery && motionAllowedNow) {
            scheduleStandbyAccelerometer();
        } else {
            stopStandbyAccelerometer();
        }
    }

    private void transitionToDeepSleep(boolean lockScreenImmediately) {
        handler.removeCallbacks(transitionToDeepSleepRunnable);
        handler.removeCallbacks(armStandbyAccelRunnable);
        stopStandbyAccelerometer();
        setKeepScreenOn(false);
        if (lockScreenImmediately) {
            NurDeviceAdminReceiver.lockNowIfActive(activity);
        }
    }

    private void scheduleStandbyAccelerometer() {
        handler.removeCallbacks(armStandbyAccelRunnable);
        stopStandbyAccelerometer();
        if (accelerometer == null || !isMotionWakeAllowedNow(isInQuietHoursNow())) return;
        if (!isCharging && batteryLevel >= 0 && batteryLevel <= CRITICAL_BATTERY_PCT) return;

        long now = SystemClock.elapsedRealtime();
        long cooldownUntil = prefs.getLong(KEY_MOTION_COOLDOWN_UNTIL_MS, 0L);
        long remainingMs = MotionSchedulePolicy.remainingCooldownMs(cooldownUntil, now);
        if (cooldownUntil > 0L && remainingMs == 0L) {
            prefs.edit().putLong(KEY_MOTION_COOLDOWN_UNTIL_MS, 0L).apply();
        }
        if (remainingMs == 0L) {
            armStandbyAccelerometerIfEligible();
        } else {
            handler.postDelayed(armStandbyAccelRunnable, remainingMs);
        }
    }

    private void armStandbyAccelerometerIfEligible() {
        if (!inStandby || !resumed || accelerometer == null) return;
        if (!isMotionWakeAllowedNow(isInQuietHoursNow())) return;
        if (!isCharging && batteryLevel >= 0 && batteryLevel <= CRITICAL_BATTERY_PCT) return;
        startStandbyAccelerometer();
    }

    private boolean isInQuietHoursNow() {
        return MotionSchedulePolicy.isInQuietHours(
                System.currentTimeMillis(),
                TimeZone.getDefault(),
                quietStartMinutes,
                quietEndMinutes);
    }

    private boolean isMotionWakeAllowedNow(boolean inQuietHours) {
        return MotionSchedulePolicy.isMotionWakeAllowedNow(
                motionWakeSchedule, inQuietHours, isCharging, quietHoursWhileCharging);
    }

    private void recordFalseWake() {
        consecutiveFalseWakes = Math.min(consecutiveFalseWakes + 1, 5);
        detector.setBackoffLevel(consecutiveFalseWakes);
        long cooldownMs = MotionSchedulePolicy.cooldownDurationForFalseWakes(consecutiveFalseWakes);
        long until = SystemClock.elapsedRealtime() + cooldownMs;
        prefs.edit()
                .putInt(KEY_CONSECUTIVE_FALSE_WAKES, consecutiveFalseWakes)
                .putLong(KEY_MOTION_COOLDOWN_UNTIL_MS, until)
                .apply();
    }

    private void resetFalseWakeBackoff() {
        if (consecutiveFalseWakes == 0 && detector.getBackoffLevel() == 0) {
            if (prefs.getLong(KEY_MOTION_COOLDOWN_UNTIL_MS, 0L) == 0L
                    && prefs.getInt(KEY_CONSECUTIVE_FALSE_WAKES, 0) == 0) {
                return;
            }
        }
        consecutiveFalseWakes = 0;
        detector.setBackoffLevel(0);
        prefs.edit()
                .putInt(KEY_CONSECUTIVE_FALSE_WAKES, 0)
                .putLong(KEY_MOTION_COOLDOWN_UNTIL_MS, 0L)
                .apply();
    }

    private void exitStandbyImmediate() {
        cancelIdleTimers();
        inStandby = false;
        inPreDim = false;
        stopStandbyAccelerometer();
        if (standbyOverlay != null) {
            standbyOverlay.animate().cancel();
            standbyOverlay.setAlpha(0f);
            standbyOverlay.setVisibility(View.GONE);
        }
    }

    private void scheduleIdleStandby() {
        cancelIdleTimers();
        if (!resumed || inStandby || standbyMode == StandbyMode.SYSTEM) return;
        int effectiveSeconds =
                motionWoken
                        ? Math.min(timeoutSeconds, MOTION_WAKE_MAX_TIMEOUT_SECONDS)
                        : timeoutSeconds;
        long totalMs = effectiveSeconds * 1000L;
        if (!AmbientLightEngine.shouldSkipPreDim(totalMs)
                && totalMs > PRE_DIM_DURATION_MS + 2_000L) {
            handler.postDelayed(enterPreDimRunnable, totalMs - PRE_DIM_DURATION_MS);
        } else {
            handler.postDelayed(enterStandbyIdleRunnable, totalMs);
        }
    }

    private void pauseWebViewIfStandby() {
        if (inStandby && resumed) {
            pauseWebView.run();
        }
    }

    private void cancelIdleTimers() {
        handler.removeCallbacks(enterPreDimRunnable);
        handler.removeCallbacks(enterStandbyIdleRunnable);
        handler.removeCallbacks(enterStandbyExplicitRunnable);
        handler.removeCallbacks(pauseWebViewRunnable);
        handler.removeCallbacks(transitionToDeepSleepRunnable);
        handler.removeCallbacks(armStandbyAccelRunnable);
    }

    private void startStandbyAccelerometer() {
        if (sensorRegistered || sensorManager == null || accelerometer == null) return;
        detector.reset();
        sensorRegistered =
                sensorManager.registerListener(
                        sensorListener, accelerometer, SensorManager.SENSOR_DELAY_NORMAL, handler);
    }

    private void stopStandbyAccelerometer() {
        if (!sensorRegistered || sensorManager == null) return;
        sensorManager.unregisterListener(sensorListener);
        sensorRegistered = false;
    }

    private void updateKeepScreenOnForAwake() {
        setKeepScreenOn(standbyMode != StandbyMode.SYSTEM);
    }

    private void setKeepScreenOn(boolean keepOn) {
        Window window = activity.getWindow();
        if (window == null) return;
        if (keepOn) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private void registerPowerReceiver() {
        if (powerReceiverRegistered) return;
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_POWER_CONNECTED);
        filter.addAction(Intent.ACTION_POWER_DISCONNECTED);
        ContextCompat.registerReceiver(
                activity, powerReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        powerReceiverRegistered = true;
    }

    private void unregisterPowerReceiver() {
        if (!powerReceiverRegistered) return;
        try {
            activity.unregisterReceiver(powerReceiver);
        } catch (IllegalArgumentException ignored) {
            // Receiver already unregistered.
        }
        powerReceiverRegistered = false;
    }

    private void refreshBatteryStatus() {
        Intent battery =
                activity.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (battery == null) return;
        int plugged = battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        isCharging = plugged != 0;
        int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        if (level >= 0 && scale > 0) {
            batteryLevel = Math.round((level * 100f) / scale);
        }
    }

    private int querySystemScreenTimeoutMs() {
        try {
            return Settings.System.getInt(
                    activity.getContentResolver(), Settings.System.SCREEN_OFF_TIMEOUT, 30_000);
        } catch (RuntimeException ignored) {
            return 30_000;
        }
    }

    private void notifyStandbyState(boolean standby) {
        if (eventSink != null) {
            eventSink.onStandbyStateChanged(standby, isCharging);
        }
    }

    private static int clampTimeout(int seconds) {
        return Math.max(MIN_TIMEOUT_SECONDS, Math.min(seconds, MAX_TIMEOUT_SECONDS));
    }
}
