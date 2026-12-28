package app.nur.home;

import java.util.Locale;

/**
 * Intelligent low-rate accelerometer motion & pickup detector for bedside/wall-panel dark standby.
 *
 * <p>Designed to feel responsive to real human interaction while rejecting ambient bumps, speakers,
 * fans, footsteps, and accidental repeated jostles:
 * <ul>
 *   <li><strong>Dynamic surface noise floor:</strong> Tracks resting micro-vibrations and
 *       automatically lifts the trigger floor above ambient surface noise.</li>
 *   <li><strong>Face-down rejection:</strong> Stays asleep when resting face-down ({@code z <
 *       -7.5 m/s²}) until deliberately flipped face-up.</li>
 *   <li><strong>Intentional motion discrimination:</strong> Combines sustained dynamic acceleration
 *       and gravity-vector orientation tilt at ~5 Hz ({@code SENSOR_DELAY_NORMAL}).</li>
 *   <li><strong>Adaptive false-wake backoff:</strong> Automatically tightens thresholds and
 *       disables single-sample spikes when prior motion wakes went untouched.</li>
 * </ul>
 */
public final class MotionDetector {
    public enum Sensitivity {
        LOW("low", 1.90f, Float.MAX_VALUE, 3.40f, 3),
        MEDIUM("medium", 1.15f, 3.80f, 2.35f, 2),
        HIGH("high", 0.75f, 2.10f, 1.60f, 2);

        public final String key;
        final float sustainedDelta;
        final float spikeDelta;
        final float tiltDelta;
        final int requiredConsecutiveHits;

        Sensitivity(
                String key,
                float sustainedDelta,
                float spikeDelta,
                float tiltDelta,
                int requiredConsecutiveHits) {
            this.key = key;
            this.sustainedDelta = sustainedDelta;
            this.spikeDelta = spikeDelta;
            this.tiltDelta = tiltDelta;
            this.requiredConsecutiveHits = requiredConsecutiveHits;
        }

        public static Sensitivity fromKey(String key) {
            if (key == null) return MEDIUM;
            switch (key.trim().toLowerCase(Locale.US)) {
                case "low":
                    return LOW;
                case "high":
                    return HIGH;
                default:
                    return MEDIUM;
            }
        }
    }

    static final long SETTLE_DURATION_NS = 450_000_000L;
    static final int MIN_CALIBRATION_SAMPLES = 4;
    static final int MAX_CALIBRATION_SAMPLES = 10;

    private static final float ALPHA_FAST = 0.85f;
    private static final float ALPHA_REST = 0.992f;
    private static final float ALPHA_NOISE = 0.92f;
    private static final float QUIET_DELTA = 0.18f;
    private static final float NOISE_TRACK_CEILING = 0.80f;
    private static final float REST_DRIFT_GUARD = 0.55f;
    private static final float FACE_DOWN_Z_THRESHOLD = -7.5f;
    private static final float FACE_UP_RELEASE_Z = 2.0f;

    private Sensitivity sensitivity;
    private int backoffLevel;
    private boolean calibrated;
    private long firstSampleNs = -1L;
    private int calibrationCount;
    private float sumX;
    private float sumY;
    private float sumZ;
    private float fastX;
    private float fastY;
    private float fastZ;
    private float restX;
    private float restY;
    private float restZ;
    private float noiseFloor;
    private boolean restingFaceDown;
    private int consecutiveHits;
    private int consecutiveTiltHits;

    public MotionDetector(Sensitivity sensitivity) {
        this.sensitivity = sensitivity != null ? sensitivity : Sensitivity.MEDIUM;
    }

    public Sensitivity getSensitivity() {
        return sensitivity;
    }

    public void setSensitivity(Sensitivity sensitivity) {
        this.sensitivity = sensitivity != null ? sensitivity : Sensitivity.MEDIUM;
    }

    public int getBackoffLevel() {
        return backoffLevel;
    }

    /**
     * Raises thresholds temporarily after consecutive untouched motion wakes (0 = normal, 1 =
     * 1.35x tighter with spikes disabled, 2+ = 1.75x tighter + extra hit required).
     */
    public void setBackoffLevel(int level) {
        this.backoffLevel = Math.max(0, Math.min(level, 3));
    }

    public float getNoiseFloor() {
        return noiseFloor;
    }

    public boolean isRestingFaceDown() {
        return restingFaceDown;
    }

    public void reset() {
        calibrated = false;
        firstSampleNs = -1L;
        calibrationCount = 0;
        sumX = 0f;
        sumY = 0f;
        sumZ = 0f;
        fastX = 0f;
        fastY = 0f;
        fastZ = 0f;
        restX = 0f;
        restY = 0f;
        restZ = 0f;
        noiseFloor = 0f;
        restingFaceDown = false;
        consecutiveHits = 0;
        consecutiveTiltHits = 0;
    }

    public boolean isCalibrated() {
        return calibrated;
    }

    /**
     * Feed one accelerometer reading in m/s² along with its monotonic sensor timestamp in ns.
     *
     * @return {@code true} when the sample sequence indicates intentional pickup, tilt, or
     *     deliberate nudge above ambient surface vibration.
     */
    public boolean onSample(float x, float y, float z, long timestampNs) {
        if (!calibrated) {
            if (firstSampleNs < 0L) {
                firstSampleNs = timestampNs;
            }
            sumX += x;
            sumY += y;
            sumZ += z;
            calibrationCount++;
            long elapsed = Math.max(0L, timestampNs - firstSampleNs);
            if (calibrationCount >= MIN_CALIBRATION_SAMPLES
                    && (elapsed >= SETTLE_DURATION_NS
                            || calibrationCount >= MAX_CALIBRATION_SAMPLES)) {
                float inv = 1f / calibrationCount;
                fastX = sumX * inv;
                fastY = sumY * inv;
                fastZ = sumZ * inv;
                restX = fastX;
                restY = fastY;
                restZ = fastZ;
                restingFaceDown = restZ <= FACE_DOWN_Z_THRESHOLD;
                calibrated = true;
            }
            return false;
        }

        float dx = x - fastX;
        float dy = y - fastY;
        float dz = z - fastZ;
        float delta = (float) Math.sqrt(dx * dx + dy * dy + dz * dz);

        fastX = ALPHA_FAST * fastX + (1f - ALPHA_FAST) * x;
        fastY = ALPHA_FAST * fastY + (1f - ALPHA_FAST) * y;
        fastZ = ALPHA_FAST * fastZ + (1f - ALPHA_FAST) * z;

        // If the phone is resting face-down, ignore all movement until it is actually flipped up.
        if (restingFaceDown) {
            if (fastZ >= FACE_UP_RELEASE_Z) {
                restingFaceDown = false;
                return true;
            }
            return false;
        }

        float backoffScale = backoffLevel == 0 ? 1.0f : (backoffLevel == 1 ? 1.35f : 1.75f);
        float dynamicNoiseGuard = noiseFloor * 4.0f + 0.35f;
        float effectiveSustained =
                Math.max(sensitivity.sustainedDelta * backoffScale, dynamicNoiseGuard);
        float effectiveTilt = sensitivity.tiltDelta * backoffScale;
        float effectiveSpike =
                backoffLevel > 0 || sensitivity.spikeDelta == Float.MAX_VALUE
                        ? Float.MAX_VALUE
                        : Math.max(sensitivity.spikeDelta, noiseFloor * 6.5f + 1.4f);
        int requiredHits =
                sensitivity.requiredConsecutiveHits + (backoffLevel >= 2 ? 1 : 0);

        if (delta >= effectiveSpike) {
            return true;
        }
        if (delta >= effectiveSustained) {
            consecutiveHits++;
            if (consecutiveHits >= requiredHits) {
                return true;
            }
        } else {
            consecutiveHits = 0;
        }

        float tx = fastX - restX;
        float ty = fastY - restY;
        float tz = fastZ - restZ;
        float tiltShift = (float) Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (tiltShift >= effectiveTilt) {
            consecutiveTiltHits++;
            if (consecutiveTiltHits >= 2) {
                return true;
            }
        } else {
            consecutiveTiltHits = 0;
        }

        // Adapt noise floor to ambient surface vibrations (fans, AC, desk typing, speakers).
        if (delta < NOISE_TRACK_CEILING && tiltShift < REST_DRIFT_GUARD) {
            noiseFloor = ALPHA_NOISE * noiseFloor + (1f - ALPHA_NOISE) * delta;
        }

        // Gently absorb long-term sensor bias drift when completely stationary.
        if (delta < QUIET_DELTA && tiltShift < REST_DRIFT_GUARD) {
            restX = ALPHA_REST * restX + (1f - ALPHA_REST) * fastX;
            restY = ALPHA_REST * restY + (1f - ALPHA_REST) * fastY;
            restZ = ALPHA_REST * restZ + (1f - ALPHA_REST) * fastZ;
        }
        return false;
    }
}
