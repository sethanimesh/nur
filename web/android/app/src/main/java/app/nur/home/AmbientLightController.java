package app.nur.home;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.AccelerateDecelerateInterpolator;

/**
 * Active-only Android ambient light controller that drives smooth perceptual window brightness
 * (adaptive, manual, or system) and room-lighting-dependent theme changes using a single gated
 * {@link Sensor#TYPE_LIGHT} registration.
 *
 * <p>Strictly registers the light sensor only while the display is awake, visible, and at least one
 * feature requires ambient light ({@code brightnessMode == ADAPTIVE || autoThemeEnabled}). Stops
 * the sensor and cancels all timers/animators immediately on dim, standby, pause, or destroy so it
 * consumes zero standby power.
 */
public final class AmbientLightController {
    public interface ThemeListener {
        void onAmbientThemeChanged(String theme, float lux, String condition);
    }

    public static final class Snapshot {
        public final boolean sensorAvailable;
        public final float lux;
        public final String condition;
        public final String resolvedTheme;
        public final int screenBrightnessPercent;

        Snapshot(
                boolean sensorAvailable,
                float lux,
                String condition,
                String resolvedTheme,
                int screenBrightnessPercent) {
            this.sensorAvailable = sensorAvailable;
            this.lux = lux;
            this.condition = condition;
            this.resolvedTheme = resolvedTheme;
            this.screenBrightnessPercent = screenBrightnessPercent;
        }
    }

    // Fast wake burst (50 ms) settles initial lighting immediately; steady tracking uses 400 ms.
    private static final int WAKE_SAMPLING_PERIOD_US = 50_000;
    private static final int LIGHT_SAMPLING_PERIOD_US = 400_000;
    private static final long WAKE_FAST_SAMPLING_MS =
            AmbientLightEngine.WAKE_UPWARD_FREE_WINDOW_MS;

    private static final long BRIGHTNESS_UP_ANIM_MS = 300L;
    private static final long BRIGHTNESS_DOWN_ANIM_MS = 700L;
    private static final long WAKE_BRIGHTNESS_ANIM_MS = 180L;
    private static final long PRE_DIM_ANIM_MS = 450L;

    private final Activity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final SensorManager sensorManager;
    private final Sensor lightSensor;
    private final AmbientLightEngine engine;
    private final AccelerateDecelerateInterpolator interpolator =
            new AccelerateDecelerateInterpolator();

    private ThemeListener themeListener;
    private AmbientLightEngine.BrightnessMode brightnessMode;
    private boolean autoThemeEnabled;
    private boolean active;
    private boolean preDimmed;
    private boolean sensorRegistered;
    private boolean sensorFastSampling;
    private boolean awaitingFirstWakeAnim;
    private float currentPerceptualBrightness = -1f;
    private ValueAnimator brightnessAnimator;

    private final Runnable dwellTickRunnable = this::onDwellTick;
    private final Runnable downgradeSamplingRunnable = this::downgradeToSteadySampling;

    private final SensorEventListener lightListener =
            new SensorEventListener() {
                @Override
                public void onSensorChanged(SensorEvent event) {
                    if (!active || preDimmed || event.values == null || event.values.length < 1) {
                        return;
                    }
                    AmbientLightEngine.SampleResult result =
                            engine.onLuxSample(event.values[0], SystemClock.elapsedRealtime());
                    handleSampleResult(result);
                }

                @Override
                public void onAccuracyChanged(Sensor sensor, int accuracy) {
                    // No-op.
                }
            };

    public AmbientLightController(
            Activity activity,
            boolean adaptiveBrightnessEnabled,
            AmbientLightEngine.BrightnessLevel level) {
        this(
                activity,
                AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(adaptiveBrightnessEnabled),
                level,
                0,
                AmbientLightEngine.DEFAULT_MANUAL_PERCENT,
                true);
    }

    public AmbientLightController(
            Activity activity,
            AmbientLightEngine.BrightnessMode brightnessMode,
            AmbientLightEngine.BrightnessLevel level,
            int brightnessOffsetPercent,
            int manualBrightnessPercent,
            boolean autoThemeEnabled) {
        this.activity = activity;
        this.brightnessMode =
                brightnessMode != null ? brightnessMode : AmbientLightEngine.BrightnessMode.ADAPTIVE;
        this.autoThemeEnabled = autoThemeEnabled;
        this.sensorManager = (SensorManager) activity.getSystemService(Context.SENSOR_SERVICE);
        this.lightSensor =
                sensorManager != null ? sensorManager.getDefaultSensor(Sensor.TYPE_LIGHT) : null;
        this.engine =
                new AmbientLightEngine(
                        this.brightnessMode,
                        level,
                        brightnessOffsetPercent,
                        manualBrightnessPercent);
    }

    public boolean isSensorAvailable() {
        return lightSensor != null;
    }

    public boolean isAdaptiveBrightnessEnabled() {
        return brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE;
    }

    public AmbientLightEngine.BrightnessMode getBrightnessMode() {
        return brightnessMode;
    }

    public AmbientLightEngine.BrightnessLevel getBrightnessLevel() {
        return engine.getBrightnessLevel();
    }

    public int getBrightnessOffsetPercent() {
        return engine.getBrightnessOffsetPercent();
    }

    public int getManualBrightnessPercent() {
        return engine.getManualBrightnessPercent();
    }

    public boolean isAutoThemeEnabled() {
        return autoThemeEnabled;
    }

    /**
     * Returns the current perceptual screen brightness percentage (0..100), or {@code -1} when
     * Android's system brightness slider is in control.
     */
    public int getCurrentScreenBrightnessPercent() {
        if (brightnessMode == AmbientLightEngine.BrightnessMode.SYSTEM) {
            return -1;
        }
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE && lightSensor == null) {
            return -1;
        }
        if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            return engine.getManualBrightnessPercent();
        }
        float perceptual =
                currentPerceptualBrightness >= 0f
                        ? currentPerceptualBrightness
                        : engine.recomputeCurrentBrightness(SystemClock.elapsedRealtime());
        return Math.max(0, Math.min(100, Math.round(perceptual * 100f)));
    }

    public void setThemeListener(ThemeListener listener) {
        this.themeListener = listener;
    }

    public Snapshot getSnapshot() {
        return new Snapshot(
                lightSensor != null,
                engine.getLastLux(),
                engine.getCondition(),
                engine.getCurrentTheme(),
                getCurrentScreenBrightnessPercent());
    }

    public void setBrightnessMode(AmbientLightEngine.BrightnessMode mode) {
        AmbientLightEngine.BrightnessMode next =
                mode != null ? mode : AmbientLightEngine.BrightnessMode.ADAPTIVE;
        if (next == this.brightnessMode) return;
        this.brightnessMode = next;
        engine.setBrightnessMode(next);
        applyActiveSettingsChange();
    }

    public void setBrightnessLevel(AmbientLightEngine.BrightnessLevel level) {
        engine.setBrightnessLevel(level);
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE) {
            applyActiveSettingsChange();
        }
    }

    public void setBrightnessOffsetPercent(int offsetPercent) {
        engine.setBrightnessOffsetPercent(offsetPercent);
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE) {
            applyActiveSettingsChange();
        }
    }

    public void setManualBrightnessPercent(int percent) {
        engine.setManualBrightnessPercent(percent);
        if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            applyActiveSettingsChange();
        }
    }

    public void setAutoThemeEnabled(boolean enabled) {
        if (this.autoThemeEnabled == enabled) return;
        this.autoThemeEnabled = enabled;
        syncSensorRegistration(false);
        if (enabled && active && !preDimmed && engine.getCurrentTheme() != null && themeListener != null) {
            themeListener.onAmbientThemeChanged(
                    engine.getCurrentTheme(), engine.getLastLux(), engine.getCondition());
        }
    }

    /** Legacy batch settings overload kept for backward compatibility. */
    public void updateSettings(
            boolean adaptiveEnabled, AmbientLightEngine.BrightnessLevel level) {
        updateSettings(
                AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(adaptiveEnabled),
                level,
                engine.getBrightnessOffsetPercent(),
                engine.getManualBrightnessPercent(),
                autoThemeEnabled);
    }

    /** Batch settings update so brightness animation and sensor gating reconcile once. */
    public void updateSettings(
            AmbientLightEngine.BrightnessMode mode,
            AmbientLightEngine.BrightnessLevel level,
            int offsetPercent,
            int manualPercent,
            boolean autoThemeEnabled) {
        this.brightnessMode =
                mode != null ? mode : AmbientLightEngine.BrightnessMode.ADAPTIVE;
        this.autoThemeEnabled = autoThemeEnabled;
        engine.setBrightnessMode(this.brightnessMode);
        engine.setBrightnessLevel(level);
        engine.setBrightnessOffsetPercent(offsetPercent);
        engine.setManualBrightnessPercent(manualPercent);
        applyActiveSettingsChange();
    }

    /**
     * Applies a safe, glare-free brightness immediately on wake before the first light reading
     * arrives so waking in a dark room never flashes full brightness.
     */
    public void applyWakePreloadBrightness() {
        long nowMs = SystemClock.elapsedRealtime();
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE && lightSensor != null) {
            cancelBrightnessAnimation();
            applyPerceptualBrightnessImmediate(engine.getWakePreloadBrightness(nowMs));
        } else if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            cancelBrightnessAnimation();
            applyPerceptualBrightnessImmediate(engine.getManualBrightness());
        } else {
            restoreSystemBrightness();
        }
    }

    /**
     * Restores a glare-free wake preload brightness strictly on {@code onPause()} (never during
     * {@code transitionToDeepSleep()} while the standby overlay is still visible) so the window
     * does not remain stuck at {@code 0.01f} across Deep Sleep.
     */
    public void restoreWakePreloadOnPause() {
        cancelBrightnessAnimation();
        long nowMs = SystemClock.elapsedRealtime();
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE && lightSensor != null) {
            applyPerceptualBrightnessImmediate(engine.getWakePreloadBrightness(nowMs));
        } else if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            applyPerceptualBrightnessImmediate(engine.getManualBrightness());
        } else {
            restoreSystemBrightness();
        }
    }

    /** Starts listening to ambient light (when gated on) while the panel is actively awake. */
    public void start(boolean snapOnWake) {
        active = true;
        preDimmed = false;
        awaitingFirstWakeAnim = snapOnWake;
        handler.removeCallbacks(dwellTickRunnable);
        handler.removeCallbacks(downgradeSamplingRunnable);
        long nowMs = SystemClock.elapsedRealtime();
        if (snapOnWake) {
            engine.resetForWake();
            applyWakePreloadBrightness();
        } else if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE
                && lightSensor != null) {
            animatePerceptualBrightnessTo(
                    engine.recomputeCurrentBrightness(nowMs), WAKE_BRIGHTNESS_ANIM_MS);
        } else if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            animatePerceptualBrightnessTo(engine.getManualBrightness(), WAKE_BRIGHTNESS_ANIM_MS);
        } else {
            restoreSystemBrightness();
        }
        syncSensorRegistration(snapOnWake);
    }

    /** Smoothly dims the display prior to standby and pauses light updates until wake/restore. */
    public void enterPreDim() {
        if (!active || preDimmed) return;
        preDimmed = true;
        handler.removeCallbacks(dwellTickRunnable);
        handler.removeCallbacks(downgradeSamplingRunnable);
        unregisterSensor();
        float base =
                currentPerceptualBrightness > 0f
                        ? currentPerceptualBrightness
                        : engine.getWakePreloadBrightness(SystemClock.elapsedRealtime());
        float dimTarget = AmbientLightEngine.computePreDimBrightness(base);
        animatePerceptualBrightnessTo(dimTarget, PRE_DIM_ANIM_MS);
    }

    /** Restores active brightness and gated sensor monitoring after a pre-sleep dim cue. */
    public void exitPreDim() {
        if (!active || !preDimmed) return;
        preDimmed = false;
        long nowMs = SystemClock.elapsedRealtime();
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE && lightSensor != null) {
            animatePerceptualBrightnessTo(
                    engine.recomputeCurrentBrightness(nowMs), WAKE_BRIGHTNESS_ANIM_MS);
        } else if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            animatePerceptualBrightnessTo(engine.getManualBrightness(), WAKE_BRIGHTNESS_ANIM_MS);
        } else {
            restoreSystemBrightness();
        }
        syncSensorRegistration(false);
    }

    /** Stops all light sensor registrations, timers, and animations (zero standby draw). */
    public void stop() {
        active = false;
        preDimmed = false;
        handler.removeCallbacks(dwellTickRunnable);
        handler.removeCallbacks(downgradeSamplingRunnable);
        cancelBrightnessAnimation();
        unregisterSensor();
    }

    public void onUserTouch() {
        long nowMs = SystemClock.elapsedRealtime();
        engine.onUserTouch(nowMs);
        long pending = engine.getPendingDwellRemainingMs(nowMs);
        handler.removeCallbacks(dwellTickRunnable);
        if (active && !preDimmed && pending > 0L) {
            handler.postDelayed(dwellTickRunnable, pending + 25L);
        }
    }

    /** Applies exact low standby window brightness (bypasses perceptual/HLG floor clamps). */
    public void setStandbyBrightness(float standbyBrightness) {
        cancelBrightnessAnimation();
        float clamped = Math.max(0.01f, Math.min(standbyBrightness, 1.0f));
        currentPerceptualBrightness = clamped;
        applyRawWindowBrightnessImmediate(clamped);
    }

    public void restoreSystemBrightness() {
        cancelBrightnessAnimation();
        currentPerceptualBrightness = -1f;
        Window window = activity.getWindow();
        if (window == null) return;
        WindowManager.LayoutParams lp = window.getAttributes();
        if (lp.screenBrightness != WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE) {
            lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
            window.setAttributes(lp);
        }
    }

    private void applyActiveSettingsChange() {
        syncSensorRegistration(false);
        if (!active || preDimmed) return;
        long nowMs = SystemClock.elapsedRealtime();
        if (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE && lightSensor != null) {
            animatePerceptualBrightnessTo(
                    engine.recomputeCurrentBrightness(nowMs), BRIGHTNESS_UP_ANIM_MS);
        } else if (brightnessMode == AmbientLightEngine.BrightnessMode.MANUAL) {
            animatePerceptualBrightnessTo(engine.getManualBrightness(), WAKE_BRIGHTNESS_ANIM_MS);
        } else {
            restoreSystemBrightness();
        }
    }

    private boolean shouldUseLightSensor() {
        return active
                && !preDimmed
                && lightSensor != null
                && (brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE
                        || autoThemeEnabled);
    }

    private void syncSensorRegistration(boolean fastWakeBurst) {
        if (!shouldUseLightSensor()) {
            handler.removeCallbacks(dwellTickRunnable);
            handler.removeCallbacks(downgradeSamplingRunnable);
            unregisterSensor();
            return;
        }
        registerSensor(fastWakeBurst);
    }

    private void downgradeToSteadySampling() {
        if (!shouldUseLightSensor() || !sensorRegistered || !sensorFastSampling) return;
        unregisterSensor();
        registerSensor(false);
    }

    private void onDwellTick() {
        if (!active || preDimmed) return;
        AmbientLightEngine.SampleResult result = engine.onDwellTick(SystemClock.elapsedRealtime());
        handleSampleResult(result);
    }

    private void handleSampleResult(AmbientLightEngine.SampleResult result) {
        boolean adaptiveActive =
                brightnessMode == AmbientLightEngine.BrightnessMode.ADAPTIVE
                        && lightSensor != null;
        if (adaptiveActive && result.brightnessChanged) {
            boolean brightening =
                    currentPerceptualBrightness < 0f
                            || result.targetBrightness > currentPerceptualBrightness;
            long animMs =
                    awaitingFirstWakeAnim
                            ? WAKE_BRIGHTNESS_ANIM_MS
                            : (brightening ? BRIGHTNESS_UP_ANIM_MS : BRIGHTNESS_DOWN_ANIM_MS);
            awaitingFirstWakeAnim = false;
            animatePerceptualBrightnessTo(result.targetBrightness, animMs);
        } else if (awaitingFirstWakeAnim) {
            awaitingFirstWakeAnim = false;
        }

        handler.removeCallbacks(dwellTickRunnable);
        if (result.pendingDwellMs > 0L && shouldUseLightSensor()) {
            handler.postDelayed(dwellTickRunnable, result.pendingDwellMs + 25L);
        }

        if (autoThemeEnabled
                && result.themeChanged
                && result.resolvedTheme != null
                && themeListener != null) {
            themeListener.onAmbientThemeChanged(
                    result.resolvedTheme, result.smoothedLux, result.condition);
        }
    }

    private void registerSensor(boolean fastWakeBurst) {
        if (sensorManager == null || lightSensor == null) return;
        if (sensorRegistered && sensorFastSampling == fastWakeBurst) return;
        if (sensorRegistered) {
            unregisterSensor();
        }
        int periodUs = fastWakeBurst ? WAKE_SAMPLING_PERIOD_US : LIGHT_SAMPLING_PERIOD_US;
        sensorRegistered =
                sensorManager.registerListener(lightListener, lightSensor, periodUs, handler);
        sensorFastSampling = sensorRegistered && fastWakeBurst;
        handler.removeCallbacks(downgradeSamplingRunnable);
        if (sensorFastSampling) {
            handler.postDelayed(downgradeSamplingRunnable, WAKE_FAST_SAMPLING_MS);
        }
    }

    private void unregisterSensor() {
        if (!sensorRegistered || sensorManager == null) return;
        sensorManager.unregisterListener(lightListener);
        sensorRegistered = false;
        sensorFastSampling = false;
    }

    private void animatePerceptualBrightnessTo(float targetPerceptual, long durationMs) {
        float clampedTarget = Math.max(0.01f, Math.min(targetPerceptual, 1.0f));
        cancelBrightnessAnimation();
        if (currentPerceptualBrightness < 0f
                || Math.abs(currentPerceptualBrightness - clampedTarget) < 0.01f) {
            applyPerceptualBrightnessImmediate(clampedTarget);
            return;
        }
        float start = currentPerceptualBrightness;
        ValueAnimator animator = ValueAnimator.ofFloat(start, clampedTarget);
        animator.setDuration(durationMs);
        animator.setInterpolator(interpolator);
        animator.addUpdateListener(
                animation -> applyPerceptualBrightnessImmediate((float) animation.getAnimatedValue()));
        brightnessAnimator = animator;
        animator.start();
    }

    private void cancelBrightnessAnimation() {
        if (brightnessAnimator != null) {
            brightnessAnimator.cancel();
            brightnessAnimator = null;
        }
    }

    private void applyPerceptualBrightnessImmediate(float perceptualBrightness) {
        float clamped = Math.max(0.01f, Math.min(perceptualBrightness, 1.0f));
        currentPerceptualBrightness = clamped;
        float windowBrightness =
                AmbientLightEngine.toWindowBrightness(clamped, Build.VERSION.SDK_INT);
        applyRawWindowBrightnessImmediate(windowBrightness);
    }

    private void applyRawWindowBrightnessImmediate(float windowBrightness) {
        float clamped = Math.max(0.01f, Math.min(windowBrightness, 1.0f));
        Window window = activity.getWindow();
        if (window == null) return;
        WindowManager.LayoutParams lp = window.getAttributes();
        if (Math.abs(lp.screenBrightness - clamped) > 0.002f) {
            lp.screenBrightness = clamped;
            window.setAttributes(lp);
        }
    }
}
