package app.nur.home;

import java.util.Locale;

/**
 * Pure, deterministic ambient-light processor for calm perceptual adaptive screen brightness and
 * room-lighting-dependent theme selection.
 *
 * <p>Designed to feel steady and readable on continuous-rate light sensors (such as Samsung's 5 Hz
 * {@code TMD49XX}) as well as on-change sensors, while running strictly when the screen is awake:
 * <ul>
 *   <li>Maps ambient lux in perceptual slider space ({@code log10(lux + 1) / 3.2} with exponent
 *       {@code 1.15}) plus preset and fine user trim offset ({@code -20%..+20%}).</li>
 *   <li>Converts perceptual brightness to {@code WindowManager.LayoutParams.screenBrightness}
 *       appropriately per Android API level: direct on API &lt; 28 (e.g. Galaxy S7 edge OLED AID
 *       LUT), AOSP HLG {@code convertGammaToLinear} on API &gt;= 28.</li>
 *   <li>Uses asymmetric log-lux smoothing ({@code tau = 0.9 s} up / {@code 1.8 s} down),
 *       asymmetric deadbands (4% up / 7% down), and asymmetric dwell confirmation (0.9 s brighten /
 *       3.5 s dim) with tail settling so brightness reaches target without stalling short.</li>
 *   <li>Provides a 2.0 s post-wake upward-free settle window so hand shadows or cold-start
 *       {@code 0 lx} frames self-correct immediately upon lifting the hand.</li>
 *   <li>Freezes downward brightness and theme transitions for 2.5 s after any screen touch so
 *       reaching across the bezel sensor never triggers dimming.</li>
 * </ul>
 */
public final class AmbientLightEngine {
    public enum BrightnessMode {
        ADAPTIVE("adaptive"),
        MANUAL("manual"),
        SYSTEM("system");

        public final String key;

        BrightnessMode(String key) {
            this.key = key;
        }

        public static BrightnessMode fromKey(String key) {
            if (key == null) return ADAPTIVE;
            switch (key.trim().toLowerCase(Locale.US)) {
                case "manual":
                    return MANUAL;
                case "system":
                    return SYSTEM;
                default:
                    return ADAPTIVE;
            }
        }

        public static BrightnessMode fromLegacyAdaptive(boolean adaptive) {
            return adaptive ? ADAPTIVE : SYSTEM;
        }
    }

    public enum BrightnessLevel {
        DIM("dim", 0.85f, -0.05f, 0.05f, 0.85f),
        BALANCED("balanced", 1.00f, 0.00f, 0.08f, 1.00f),
        BRIGHT("bright", 1.08f, 0.08f, 0.14f, 1.00f);

        public final String key;
        final float scale;
        final float offset;
        final float minBrightness;
        final float maxBrightness;

        BrightnessLevel(
                String key, float scale, float offset, float minBrightness, float maxBrightness) {
            this.key = key;
            this.scale = scale;
            this.offset = offset;
            this.minBrightness = minBrightness;
            this.maxBrightness = maxBrightness;
        }

        public static BrightnessLevel fromKey(String key) {
            if (key == null) return BALANCED;
            switch (key.trim().toLowerCase(Locale.US)) {
                case "dim":
                    return DIM;
                case "bright":
                    return BRIGHT;
                default:
                    return BALANCED;
            }
        }
    }

    public static final String THEME_DARK = "obsidian";
    public static final String THEME_LIGHT = "limestone";

    // Wide hysteresis band (20..65 lx) prevents theme oscillation and preserves AMOLED battery.
    static final float DARK_TO_LIGHT_LUX = 65f;
    static final float LIGHT_TO_DARK_LUX = 20f;
    static final float INITIAL_MIDPOINT_LUX = 38f;

    // Theme dwell times reject brief shadows while responding cleanly to room light switches.
    static final long THEME_BRIGHTEN_DWELL_MS = 2_000L;
    static final long THEME_DARKEN_DWELL_MS = 3_500L;

    // Asymmetric brightness hysteresis + dwell (snappy brighten, calm deliberate dim).
    static final float BRIGHTNESS_UP_DEADBAND = 0.04f;
    static final float BRIGHTNESS_DOWN_DEADBAND = 0.07f;
    static final long BRIGHTNESS_UP_DWELL_MS = 350L;
    static final long BRIGHTNESS_DOWN_DWELL_MS = 3_500L;

    // Tail settling & on-change convergence thresholds.
    static final float EMA_TAIL_SETTLE_EPSILON = 0.015f;
    static final float EMA_RAW_CONVERGE_LOG_EPSILON = 0.015f;
    static final long EMA_CONVERGE_TICK_MS = 200L;

    // Touching near the top-bezel light sensor can cast a momentary hand shadow.
    static final long TOUCH_SHADOW_GUARD_MS = 2_500L;

    // Asymmetric log-lux smoothing: fast upward recovery, calm downward damping.
    private static final double SMOOTH_UP_TAU_MS = 380.0;
    private static final double SMOOTH_DOWN_TAU_MS = 1_800.0;

    // Post-wake upward-free settle window recovers immediately from hand shadows / cold 0 lx.
    static final long WAKE_UPWARD_FREE_WINDOW_MS = 3_000L;
    static final long WAKE_PRELOAD_FRESH_MS = 5 * 60 * 1_000L;

    // Perceptual slider-space curve constants.
    static final float BASE_MIN_BRIGHTNESS = 0.08f;
    static final float BASE_MAX_BRIGHTNESS = 1.00f;
    static final float MIN_ADAPTIVE_BRIGHTNESS = 0.05f;
    static final float MAX_LOG_LUX = 3.2f; // ~1,585 lux (indoor -> bright sunny window)
    static final float CURVE_EXPONENT = 1.15f;

    // Wake preload bounds (perceptual space).
    static final float DEFAULT_WAKE_BRIGHTNESS = 0.22f;
    static final float MAX_WAKE_PRELOAD_BRIGHTNESS = 0.45f;
    static final float STALE_WAKE_PRELOAD_CAP = 0.22f;

    // Offset & manual brightness bounds.
    public static final int MIN_OFFSET_PERCENT = -20;
    public static final int MAX_OFFSET_PERCENT = 20;
    public static final int MIN_MANUAL_PERCENT = 10;
    public static final int MAX_MANUAL_PERCENT = 100;
    public static final int DEFAULT_MANUAL_PERCENT = 60;

    // Pre-dim parameters (gentler cue; skipped for short <= 10s motion-wake peeks).
    public static final float PRE_DIM_FLOOR = 0.05f;
    public static final float PRE_DIM_RATIO = 0.42f;
    public static final float PRE_DIM_CAP = 0.18f;
    public static final long PRE_DIM_DEFAULT_DURATION_MS = 2_500L;
    public static final long PRE_DIM_MIN_TIMEOUT_MS = 10_000L;

    // AOSP BrightnessUtils Hybrid Log-Gamma (HLG) constants for API >= 28 linear window space.
    private static final float HLG_R = 0.5f;
    private static final float HLG_A = 0.17883277f;
    private static final float HLG_B = 0.28466892f;
    private static final float HLG_C = 0.55991073f;
    static final float API28_MIN_LINEAR_BRIGHTNESS = 0.02f;

    public static final class SampleResult {
        public final float smoothedLux;
        public final String condition;
        public final float targetBrightness;
        public final boolean brightnessChanged;
        public final String resolvedTheme;
        public final boolean themeChanged;
        public final long pendingDwellMs;

        SampleResult(
                float smoothedLux,
                String condition,
                float targetBrightness,
                boolean brightnessChanged,
                String resolvedTheme,
                boolean themeChanged,
                long pendingDwellMs) {
            this.smoothedLux = smoothedLux;
            this.condition = condition;
            this.targetBrightness = targetBrightness;
            this.brightnessChanged = brightnessChanged;
            this.resolvedTheme = resolvedTheme;
            this.themeChanged = themeChanged;
            this.pendingDwellMs = pendingDwellMs;
        }
    }

    private BrightnessMode brightnessMode;
    private BrightnessLevel brightnessLevel;
    private int brightnessOffsetPercent;
    private int manualBrightnessPercent;

    private boolean hasReading;
    private float smoothedLogLux;
    private float lastRawLogLux;
    private float lastLux = -1f;
    private long lastSampleMs = -1L;
    private float appliedBrightness = -1f;
    private String currentTheme;
    private boolean awaitingWakeSnap = true;
    private long wakeSnapAtMs = -1L;
    private boolean settlingUpward = false;

    // Pending brightness dwell state: +1 brightening, -1 dimming, 0 none.
    private int pendingBrightnessDir = 0;
    private long pendingBrightnessSinceMs = -1L;
    private long pendingBrightnessRequiredMs = 0L;

    // Pending theme dwell state.
    private String pendingTheme;
    private long pendingThemeSinceMs = -1L;
    private long pendingThemeRequiredMs = 0L;

    private long lastTouchMs = -10_000L;

    public AmbientLightEngine(BrightnessLevel brightnessLevel) {
        this(BrightnessMode.ADAPTIVE, brightnessLevel, 0, DEFAULT_MANUAL_PERCENT);
    }

    public AmbientLightEngine(
            BrightnessMode brightnessMode,
            BrightnessLevel brightnessLevel,
            int brightnessOffsetPercent,
            int manualBrightnessPercent) {
        this.brightnessMode =
                brightnessMode != null ? brightnessMode : BrightnessMode.ADAPTIVE;
        this.brightnessLevel =
                brightnessLevel != null ? brightnessLevel : BrightnessLevel.BALANCED;
        this.brightnessOffsetPercent = clampOffsetPercent(brightnessOffsetPercent);
        this.manualBrightnessPercent = clampManualPercent(manualBrightnessPercent);
    }

    public BrightnessMode getBrightnessMode() {
        return brightnessMode;
    }

    public void setBrightnessMode(BrightnessMode mode) {
        BrightnessMode next = mode != null ? mode : BrightnessMode.ADAPTIVE;
        if (next != this.brightnessMode) {
            this.brightnessMode = next;
            this.appliedBrightness = -1f;
            this.settlingUpward = false;
            clearPendingBrightness();
        }
    }

    public BrightnessLevel getBrightnessLevel() {
        return brightnessLevel;
    }

    public void setBrightnessLevel(BrightnessLevel level) {
        BrightnessLevel next = level != null ? level : BrightnessLevel.BALANCED;
        if (next != this.brightnessLevel) {
            this.brightnessLevel = next;
            this.appliedBrightness = -1f;
            this.settlingUpward = false;
            clearPendingBrightness();
        }
    }

    public int getBrightnessOffsetPercent() {
        return brightnessOffsetPercent;
    }

    public void setBrightnessOffsetPercent(int offsetPercent) {
        int next = clampOffsetPercent(offsetPercent);
        if (next != this.brightnessOffsetPercent) {
            this.brightnessOffsetPercent = next;
            this.appliedBrightness = -1f;
            this.settlingUpward = false;
            clearPendingBrightness();
        }
    }

    public int getManualBrightnessPercent() {
        return manualBrightnessPercent;
    }

    public void setManualBrightnessPercent(int percent) {
        this.manualBrightnessPercent = clampManualPercent(percent);
    }

    /** Returns the manual target brightness in perceptual slider space [0.10..1.00]. */
    public float getManualBrightness() {
        return manualBrightnessPercent / 100f;
    }

    public void resetForWake() {
        awaitingWakeSnap = true;
        wakeSnapAtMs = -1L;
        appliedBrightness = -1f;
        settlingUpward = false;
        clearPendingBrightness();
        clearPendingTheme();
    }

    public void onUserTouch(long nowMs) {
        lastTouchMs = nowMs;
        // Cancel any in-flight dimming/darkening that began as a hand approached the screen.
        if (pendingBrightnessDir < 0) {
            clearPendingBrightness();
        }
        if (THEME_DARK.equals(pendingTheme)) {
            clearPendingTheme();
        }
    }

    public boolean hasReading() {
        return hasReading;
    }

    public float getLastLux() {
        return lastLux;
    }

    public String getCurrentTheme() {
        return currentTheme;
    }

    public String getCondition() {
        return hasReading ? describeCondition(lastLux) : "";
    }

    /**
     * Safe, glare-free perceptual brightness to apply immediately upon wake before the first fresh
     * ambient lux sample arrives.
     */
    public float getWakePreloadBrightness() {
        return getWakePreloadBrightness(-1L);
    }

    /**
     * Timestamp-aware wake preload brightness: if the last reading is fresher than 5 minutes,
     * preloads up to {@code 0.45f}; otherwise caps at {@code 0.22f} so waking in a dark bedroom
     * hours after daytime never glares.
     */
    public float getWakePreloadBrightness(long nowMs) {
        if (brightnessMode == BrightnessMode.MANUAL) {
            return getManualBrightness();
        }
        if (!hasReading) {
            float presetDefault =
                    clamp(
                            DEFAULT_WAKE_BRIGHTNESS * brightnessLevel.scale
                                    + brightnessLevel.offset,
                            brightnessLevel.minBrightness,
                            0.32f);
            return clamp(
                    presetDefault + (brightnessOffsetPercent / 100f),
                    MIN_ADAPTIVE_BRIGHTNESS,
                    MAX_WAKE_PRELOAD_BRIGHTNESS);
        }
        float computed = computeBrightness(lastLux, brightnessLevel, brightnessOffsetPercent);
        boolean fresh =
                nowMs < 0L
                        || (lastSampleMs >= 0L
                                && nowMs >= lastSampleMs
                                && (nowMs - lastSampleMs) < WAKE_PRELOAD_FRESH_MS);
        float cap = fresh ? MAX_WAKE_PRELOAD_BRIGHTNESS : STALE_WAKE_PRELOAD_CAP;
        return Math.min(computed, cap);
    }

    /** Recomputes target perceptual brightness for the latest reading after a settings change. */
    public float recomputeCurrentBrightness() {
        return recomputeCurrentBrightness(-1L);
    }

    /** Timestamp-aware variant of {@link #recomputeCurrentBrightness()}. */
    public float recomputeCurrentBrightness(long nowMs) {
        if (brightnessMode == BrightnessMode.MANUAL) {
            return getManualBrightness();
        }
        if (!hasReading) {
            return getWakePreloadBrightness(nowMs);
        }
        float target = computeBrightness(lastLux, brightnessLevel, brightnessOffsetPercent);
        appliedBrightness = target;
        settlingUpward = false;
        clearPendingBrightness();
        return target;
    }

    /**
     * Processes one ambient light sensor sample in lux with a monotonic elapsed timestamp in ms.
     */
    public SampleResult onLuxSample(float rawLux, long nowMs) {
        float clampedLux = Float.isFinite(rawLux) ? Math.max(0f, rawLux) : 0f;
        float logLux = (float) Math.log10(clampedLux + 1.0);
        boolean touchShadowActive =
                nowMs >= lastTouchMs && (nowMs - lastTouchMs) < TOUCH_SHADOW_GUARD_MS;

        // While actively touching the screen, ignore downward lux dips caused by fingers/hand
        // passing near the top-bezel light sensor (at any room brightness, not just dark rooms).
        if (hasReading && !awaitingWakeSnap && touchShadowActive && clampedLux < lastLux * 0.85f) {
            float existingTarget =
                    appliedBrightness >= 0f
                            ? appliedBrightness
                            : computeBrightness(lastLux, brightnessLevel, brightnessOffsetPercent);
            return new SampleResult(
                    lastLux,
                    describeCondition(lastLux),
                    existingTarget,
                    false,
                    currentTheme,
                    false,
                    getPendingDwellRemainingMs(nowMs));
        }

        boolean inWakeUpwardWindow =
                !awaitingWakeSnap
                        && wakeSnapAtMs >= 0L
                        && nowMs >= wakeSnapAtMs
                        && (nowMs - wakeSnapAtMs) <= WAKE_UPWARD_FREE_WINDOW_MS;

        lastRawLogLux = logLux;
        if (!hasReading || awaitingWakeSnap || lastSampleMs < 0L) {
            smoothedLogLux = logLux;
            hasReading = true;
        } else if (inWakeUpwardWindow && logLux > smoothedLogLux) {
            // Fast upward recovery during the 2 s post-wake window (e.g. waking hand lifting off
            // the top-bezel sensor or a cold-start 0 lx frame) when the step is meaningful.
            float rawTarget =
                    computeBrightness(clampedLux, brightnessLevel, brightnessOffsetPercent);
            if (appliedBrightness >= 0f
                    && (rawTarget - appliedBrightness) >= BRIGHTNESS_UP_DEADBAND) {
                smoothedLogLux = logLux;
            } else {
                long dtMs = Math.max(0L, nowMs - lastSampleMs);
                float alpha = (float) (1.0 - Math.exp(-dtMs / SMOOTH_UP_TAU_MS));
                alpha = clamp(alpha, 0.06f, 1.0f);
                smoothedLogLux = alpha * logLux + (1f - alpha) * smoothedLogLux;
            }
        } else {
            long dtMs = Math.max(0L, nowMs - lastSampleMs);
            double tau = logLux >= smoothedLogLux ? SMOOTH_UP_TAU_MS : SMOOTH_DOWN_TAU_MS;
            float alpha = (float) (1.0 - Math.exp(-dtMs / tau));
            alpha = clamp(alpha, 0.06f, 1.0f);
            smoothedLogLux = alpha * logLux + (1f - alpha) * smoothedLogLux;
            if (Math.abs(logLux - smoothedLogLux) <= EMA_RAW_CONVERGE_LOG_EPSILON) {
                smoothedLogLux = logLux;
            }
        }
        lastSampleMs = nowMs;

        return evaluate(nowMs, touchShadowActive);
    }

    /**
     * Called by a one-shot timer when an on-change sensor emits no further events during a pending
     * brightness/theme dwell window or while an EMA step is still converging to the latest raw lux.
     */
    public SampleResult onDwellTick(long nowMs) {
        if (!hasReading) {
            return new SampleResult(
                    -1f, "", getWakePreloadBrightness(nowMs), false, currentTheme, false, 0L);
        }
        boolean touchShadowActive =
                nowMs >= lastTouchMs && (nowMs - lastTouchMs) < TOUCH_SHADOW_GUARD_MS;
        long dtMs = lastSampleMs >= 0L ? Math.max(0L, nowMs - lastSampleMs) : 0L;
        if (dtMs > 0L) {
            double tau = lastRawLogLux >= smoothedLogLux ? SMOOTH_UP_TAU_MS : SMOOTH_DOWN_TAU_MS;
            float alpha = (float) (1.0 - Math.exp(-dtMs / tau));
            smoothedLogLux = alpha * lastRawLogLux + (1f - alpha) * smoothedLogLux;
            if (Math.abs(lastRawLogLux - smoothedLogLux) <= EMA_RAW_CONVERGE_LOG_EPSILON) {
                smoothedLogLux = lastRawLogLux;
            }
            lastSampleMs = nowMs;
        }
        return evaluate(nowMs, touchShadowActive);
    }

    public long getPendingDwellRemainingMs(long nowMs) {
        long brightnessRem = 0L;
        if (pendingBrightnessDir != 0
                && pendingBrightnessSinceMs >= 0L
                && pendingBrightnessRequiredMs > 0L) {
            brightnessRem =
                    Math.max(
                            1L,
                            pendingBrightnessRequiredMs
                                    - Math.max(0L, nowMs - pendingBrightnessSinceMs));
        }
        long themeRem = 0L;
        if (pendingTheme != null && pendingThemeSinceMs >= 0L && pendingThemeRequiredMs > 0L) {
            themeRem =
                    Math.max(
                            1L,
                            pendingThemeRequiredMs - Math.max(0L, nowMs - pendingThemeSinceMs));
        }

        long convergeRem = 0L;
        if (hasReading && Math.abs(lastRawLogLux - smoothedLogLux) > EMA_RAW_CONVERGE_LOG_EPSILON) {
            boolean touchShadowActive =
                    nowMs >= lastTouchMs && (nowMs - lastTouchMs) < TOUCH_SHADOW_GUARD_MS;
            if (settlingUpward && lastRawLogLux > smoothedLogLux) {
                convergeRem = EMA_CONVERGE_TICK_MS;
            } else if (needsConvergenceTick(touchShadowActive)) {
                convergeRem = EMA_CONVERGE_TICK_MS;
            }
        }

        long minRem = 0L;
        if (brightnessRem > 0L) minRem = brightnessRem;
        if (themeRem > 0L) minRem = minRem == 0L ? themeRem : Math.min(minRem, themeRem);
        if (convergeRem > 0L) minRem = minRem == 0L ? convergeRem : Math.min(minRem, convergeRem);
        return minRem;
    }

    private boolean needsConvergenceTick(boolean touchShadowActive) {
        float rawLux = (float) Math.max(0.0, Math.pow(10.0, lastRawLogLux) - 1.0);
        if (appliedBrightness >= 0f) {
            float rawTarget = computeBrightness(rawLux, brightnessLevel, brightnessOffsetPercent);
            float rawDelta = rawTarget - appliedBrightness;
            if (rawDelta >= BRIGHTNESS_UP_DEADBAND) return true;
            if (!touchShadowActive && rawDelta <= -BRIGHTNESS_DOWN_DEADBAND) return true;
        }
        if (THEME_DARK.equals(currentTheme) && rawLux >= DARK_TO_LIGHT_LUX) return true;
        if (THEME_LIGHT.equals(currentTheme)
                && !touchShadowActive
                && rawLux <= LIGHT_TO_DARK_LUX) {
            return true;
        }
        return false;
    }

    private SampleResult evaluate(long nowMs, boolean touchShadowActive) {
        float smoothedLux = (float) Math.max(0.0, Math.pow(10.0, smoothedLogLux) - 1.0);
        lastLux = smoothedLux;

        // 1. Calm perceptual adaptive brightness with asymmetric deadband, dwell & tail settle.
        float candidateBrightness =
                computeBrightness(smoothedLux, brightnessLevel, brightnessOffsetPercent);
        boolean inWakeUpwardWindow =
                !awaitingWakeSnap
                        && wakeSnapAtMs >= 0L
                        && nowMs >= wakeSnapAtMs
                        && (nowMs - wakeSnapAtMs) <= WAKE_UPWARD_FREE_WINDOW_MS;
        boolean brightnessChanged = false;
        if (appliedBrightness < 0f || awaitingWakeSnap) {
            appliedBrightness = candidateBrightness;
            brightnessChanged = true;
            settlingUpward = false;
            if (awaitingWakeSnap || wakeSnapAtMs < 0L) {
                wakeSnapAtMs = nowMs;
            }
            clearPendingBrightness();
        } else {
            float delta = candidateBrightness - appliedBrightness;
            if (inWakeUpwardWindow && delta >= BRIGHTNESS_UP_DEADBAND) {
                appliedBrightness = candidateBrightness;
                brightnessChanged = true;
                settlingUpward =
                        (lastRawLogLux - smoothedLogLux) > EMA_RAW_CONVERGE_LOG_EPSILON;
                clearPendingBrightness();
            } else if (settlingUpward && delta > 0f) {
                boolean converged =
                        Math.abs(lastRawLogLux - smoothedLogLux) <= EMA_RAW_CONVERGE_LOG_EPSILON;
                if (delta >= EMA_TAIL_SETTLE_EPSILON || (converged && delta >= 0.005f)) {
                    appliedBrightness = candidateBrightness;
                    brightnessChanged = true;
                }
                if (converged) {
                    settlingUpward = false;
                }
                clearPendingBrightness();
            } else {
                if (delta <= 0f) {
                    settlingUpward = false;
                }
                int desiredDir = 0;
                long requiredMs = 0L;
                if (delta >= BRIGHTNESS_UP_DEADBAND) {
                    desiredDir = 1;
                    requiredMs = BRIGHTNESS_UP_DWELL_MS;
                } else if (delta <= -BRIGHTNESS_DOWN_DEADBAND && !touchShadowActive) {
                    desiredDir = -1;
                    requiredMs = BRIGHTNESS_DOWN_DWELL_MS;
                }

                if (desiredDir == 0) {
                    clearPendingBrightness();
                } else if (desiredDir != pendingBrightnessDir) {
                    pendingBrightnessDir = desiredDir;
                    pendingBrightnessSinceMs = nowMs;
                    pendingBrightnessRequiredMs = requiredMs;
                } else if (pendingBrightnessSinceMs >= 0L
                        && (nowMs - pendingBrightnessSinceMs) >= requiredMs) {
                    appliedBrightness = candidateBrightness;
                    brightnessChanged = true;
                    settlingUpward =
                            desiredDir > 0
                                    && (lastRawLogLux - smoothedLogLux)
                                            > EMA_RAW_CONVERGE_LOG_EPSILON;
                    clearPendingBrightness();
                }
            }
        }

        // 2. Room-lighting theme with hysteresis and dwell time (65 lx light / 20 lx dark).
        boolean themeChanged = false;
        if (currentTheme == null) {
            currentTheme = smoothedLux >= INITIAL_MIDPOINT_LUX ? THEME_LIGHT : THEME_DARK;
            themeChanged = true;
            clearPendingTheme();
        } else if (awaitingWakeSnap) {
            String snapped = currentTheme;
            if (THEME_DARK.equals(currentTheme) && smoothedLux >= DARK_TO_LIGHT_LUX) {
                snapped = THEME_LIGHT;
            } else if (THEME_LIGHT.equals(currentTheme)
                    && smoothedLux <= LIGHT_TO_DARK_LUX
                    && !touchShadowActive) {
                snapped = THEME_DARK;
            }
            if (!snapped.equals(currentTheme)) {
                currentTheme = snapped;
                themeChanged = true;
            }
            clearPendingTheme();
        } else if (inWakeUpwardWindow
                && THEME_DARK.equals(currentTheme)
                && smoothedLux >= DARK_TO_LIGHT_LUX) {
            // Recover immediately from a shadowed wake-tap theme snap to Obsidian.
            currentTheme = THEME_LIGHT;
            themeChanged = true;
            clearPendingTheme();
        } else {
            String desired = null;
            long requiredDwellMs = 0L;
            if (THEME_DARK.equals(currentTheme) && smoothedLux >= DARK_TO_LIGHT_LUX) {
                desired = THEME_LIGHT;
                requiredDwellMs = THEME_BRIGHTEN_DWELL_MS;
            } else if (THEME_LIGHT.equals(currentTheme)
                    && smoothedLux <= LIGHT_TO_DARK_LUX
                    && !touchShadowActive) {
                desired = THEME_DARK;
                requiredDwellMs = THEME_DARKEN_DWELL_MS;
            }

            if (desired == null) {
                clearPendingTheme();
            } else if (!desired.equals(pendingTheme)) {
                pendingTheme = desired;
                pendingThemeSinceMs = nowMs;
                pendingThemeRequiredMs = requiredDwellMs;
            } else if (pendingThemeSinceMs >= 0L
                    && (nowMs - pendingThemeSinceMs) >= requiredDwellMs) {
                currentTheme = desired;
                themeChanged = true;
                clearPendingTheme();
            }
        }

        awaitingWakeSnap = false;
        return new SampleResult(
                smoothedLux,
                describeCondition(smoothedLux),
                appliedBrightness >= 0f ? appliedBrightness : candidateBrightness,
                brightnessChanged,
                currentTheme,
                themeChanged,
                getPendingDwellRemainingMs(nowMs));
    }

    private void clearPendingBrightness() {
        pendingBrightnessDir = 0;
        pendingBrightnessSinceMs = -1L;
        pendingBrightnessRequiredMs = 0L;
    }

    private void clearPendingTheme() {
        pendingTheme = null;
        pendingThemeSinceMs = -1L;
        pendingThemeRequiredMs = 0L;
    }

    /** Maps illuminance (lux) to perceptual slider-space brightness with zero user trim. */
    public static float computeBrightness(float lux, BrightnessLevel level) {
        return computeBrightness(lux, level, 0);
    }

    /**
     * Maps illuminance (lux) to perceptual slider-space brightness [0.05..1.00] using the comfort
     * preset and user fine-tune trim offset ({@code -20..+20} percent).
     */
    public static float computeBrightness(float lux, BrightnessLevel level, int offsetPercent) {
        BrightnessLevel effective = level != null ? level : BrightnessLevel.BALANCED;
        double safeLux = Math.max(0.0, lux);
        double u = Math.min(1.0, Math.log10(safeLux + 1.0) / MAX_LOG_LUX);
        double base =
                BASE_MIN_BRIGHTNESS
                        + (BASE_MAX_BRIGHTNESS - BASE_MIN_BRIGHTNESS)
                                * Math.pow(u, CURVE_EXPONENT);
        float presetVal =
                clamp(
                        (float) (base * effective.scale + effective.offset),
                        effective.minBrightness,
                        effective.maxBrightness);
        float offset = clampOffsetPercent(offsetPercent) / 100f;
        return clamp(presetVal + offset, MIN_ADAPTIVE_BRIGHTNESS, 1.0f);
    }

    /**
     * Converts perceptual slider-space brightness [0..1] to the float expected by
     * {@link android.view.WindowManager.LayoutParams#screenBrightness} for the given Android SDK.
     *
     * <p>On API &lt; 28 (e.g. Samsung Galaxy S7 edge on Android 8.0), {@code screenBrightness}
     * maps linearly into 0..255 hardware OLED LUT codes, so perceptual values apply directly. On
     * API &gt;= 28, {@code screenBrightness} operates in linear backlight space, so perceptual
     * values are converted via AOSP's HLG {@code convertGammaToLinear} curve clamped to
     * {@code [0.02f, 1.0f]}.
     */
    public static float toWindowBrightness(float perceptual, int sdkInt) {
        float p = clamp(perceptual, 0.01f, 1.0f);
        if (sdkInt < 28) {
            return p;
        }
        double ret;
        if (p <= HLG_R) {
            double ratio = p / HLG_R;
            ret = ratio * ratio;
        } else {
            ret = Math.exp((p - HLG_C) / HLG_A) + HLG_B;
        }
        float linear = (float) (ret / 12.0);
        return clamp(linear, API28_MIN_LINEAR_BRIGHTNESS, 1.0f);
    }

    /** Computes the gentle pre-dim perceptual target from the active perceptual brightness. */
    public static float computePreDimBrightness(float currentPerceptualBrightness) {
        float safeBase = clamp(currentPerceptualBrightness, MIN_ADAPTIVE_BRIGHTNESS, 1.0f);
        return clamp(Math.min(safeBase * PRE_DIM_RATIO, PRE_DIM_CAP), PRE_DIM_FLOOR, PRE_DIM_CAP);
    }

    /** Returns true when the effective idle timeout is too short (&le; 10 s) for pre-dimming. */
    public static boolean shouldSkipPreDim(long effectiveTimeoutMs) {
        return effectiveTimeoutMs <= PRE_DIM_MIN_TIMEOUT_MS;
    }

    public static int clampOffsetPercent(int offsetPercent) {
        return Math.max(MIN_OFFSET_PERCENT, Math.min(MAX_OFFSET_PERCENT, offsetPercent));
    }

    public static int clampManualPercent(int percent) {
        return Math.max(MIN_MANUAL_PERCENT, Math.min(MAX_MANUAL_PERCENT, percent));
    }

    public static String describeCondition(float lux) {
        if (lux < 5f) return "Dark";
        if (lux < 25f) return "Dim";
        if (lux < 80f) return "Soft";
        if (lux < 300f) return "Lit";
        return "Bright";
    }

    private static float clamp(float value, float min, float max) {
        return Math.max(min, Math.min(max, value));
    }
}
