package app.nur.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MotionDetectorTest {
    private static final long STEP_NS = 200_000_000L; // ~5 Hz (SENSOR_DELAY_NORMAL)

    private static long calibrate(MotionDetector detector, float x, float y, float z) {
        long t = 1_000_000_000L;
        for (int i = 0; i < 5; i++) {
            assertFalse(detector.onSample(x, y, z, t));
            t += STEP_NS;
        }
        assertTrue(detector.isCalibrated());
        return t;
    }

    private static long calibrateFlat(MotionDetector detector) {
        return calibrate(detector, 0f, 0f, 9.81f);
    }

    @Test
    public void ignoresStationaryNoiseAndSlowThermalDriftAcrossAllSensitivities() {
        for (MotionDetector.Sensitivity s : MotionDetector.Sensitivity.values()) {
            MotionDetector detector = new MotionDetector(s);
            long t = calibrateFlat(detector);
            for (int i = 0; i < 300; i++) {
                float jitter = (i % 2 == 0 ? 0.06f : -0.06f);
                float drift = 0.0008f * i;
                assertFalse(
                        "Unexpected wake on stationary noise for " + s,
                        detector.onSample(jitter + drift, -jitter, 9.81f + jitter, t));
                t += STEP_NS;
            }
        }
    }

    @Test
    public void rejectsSingleTableBumpAndAdaptsToVibratingSurfaceNoiseFloor() {
        MotionDetector detector = new MotionDetector(MotionDetector.Sensitivity.MEDIUM);
        long t = calibrateFlat(detector);

        // Single-sample desk knock (2.2 m/s^2) must NOT wake MEDIUM.
        assertFalse(detector.onSample(2.2f, 0f, 9.81f, t));
        t += STEP_NS;
        assertFalse(detector.onSample(0f, 0f, 9.81f, t));
        t += STEP_NS;

        // Resting on a vibrating surface (e.g. fan/AC/speaker ~0.45 m/s^2 jitter) raises noise floor
        // automatically so subsequent ~1.3 m/s^2 hums stay rejected.
        for (int i = 0; i < 40; i++) {
            float vib = (i % 2 == 0 ? 0.45f : -0.45f);
            assertFalse(detector.onSample(vib, 0f, 9.81f, t));
            t += STEP_NS;
        }
        assertTrue("Noise floor should adapt upward", detector.getNoiseFloor() > 0.30f);
        assertFalse(detector.onSample(1.3f, 0f, 9.81f, t));
        t += STEP_NS;
        assertFalse(detector.onSample(1.3f, 0f, 9.81f, t));
    }

    @Test
    public void wakesOnDeliberateNudgeOrPickupTilt() {
        MotionDetector nudgeDetector = new MotionDetector(MotionDetector.Sensitivity.MEDIUM);
        long t = calibrateFlat(nudgeDetector);
        // Deliberate 2-sample nudge (~400 ms) on a calm surface wakes MEDIUM.
        assertFalse(nudgeDetector.onSample(1.35f, 0f, 9.81f, t));
        t += STEP_NS;
        assertTrue(nudgeDetector.onSample(1.45f, 0f, 9.81f, t));

        MotionDetector tiltDetector = new MotionDetector(MotionDetector.Sensitivity.MEDIUM);
        long tt = calibrateFlat(tiltDetector);
        boolean woke = false;
        for (int deg = 3; deg <= 30; deg += 3) {
            double rad = Math.toRadians(deg);
            float y = (float) (9.81 * Math.sin(rad));
            float z = (float) (9.81 * Math.cos(rad));
            if (tiltDetector.onSample(0f, y, z, tt)) {
                woke = true;
                break;
            }
            tt += STEP_NS;
        }
        assertTrue("Gentle pickup tilt should wake the panel", woke);
    }

    @Test
    public void rejectsMovementWhenFaceDownUntilFlippedFaceUp() {
        MotionDetector detector = new MotionDetector(MotionDetector.Sensitivity.HIGH);
        long t = calibrate(detector, 0f, 0f, -9.81f);
        assertTrue(detector.isRestingFaceDown());

        // Shaking or sliding while face-down must NOT wake the screen.
        assertFalse(detector.onSample(4.5f, 2.0f, -9.2f, t));
        t += STEP_NS;
        assertFalse(detector.onSample(-4.0f, 1.5f, -8.8f, t));
        t += STEP_NS;

        // Flipping phone face-up wakes cleanly.
        boolean woke = false;
        for (int i = 0; i < 8; i++) {
            if (detector.onSample(0f, 0f, 9.81f, t)) {
                woke = true;
                break;
            }
            t += STEP_NS;
        }
        assertTrue("Flipping face-down phone face-up should wake", woke);
    }

    @Test
    public void adaptiveFalseWakeBackoffTightensThresholdsAndDisablesSpikes() {
        MotionDetector detector = new MotionDetector(MotionDetector.Sensitivity.MEDIUM);
        detector.setBackoffLevel(1);
        long t = calibrateFlat(detector);

        // Single strong bump (4.2 m/s^2) that would normally spike-wake MEDIUM is blocked in backoff.
        assertFalse(detector.onSample(4.2f, 0f, 9.81f, t));
        t += STEP_NS;
        assertFalse(detector.onSample(0f, 0f, 9.81f, t));
        t += STEP_NS;

        // Moderate 2-sample nudge (1.35 m/s^2) is also blocked at backoff level 1 (needs ~1.55+).
        assertFalse(detector.onSample(1.35f, 0f, 9.81f, t));
        t += STEP_NS;
        assertFalse(detector.onSample(1.35f, 0f, 9.81f, t));

        // Resetting backoff back to 0 restores normal sensitivity.
        detector.setBackoffLevel(0);
        assertEquals(0, detector.getBackoffLevel());
    }

    @Test
    public void respectsSensitivityThresholds() {
        MotionDetector low = new MotionDetector(MotionDetector.Sensitivity.LOW);
        MotionDetector high = new MotionDetector(MotionDetector.Sensitivity.HIGH);
        long tLow = calibrateFlat(low);
        long tHigh = calibrateFlat(high);

        assertFalse(low.onSample(1.0f, 0f, 9.81f, tLow));
        assertFalse(low.onSample(1.0f, 0f, 9.81f, tLow + STEP_NS));

        assertFalse(high.onSample(1.0f, 0f, 9.81f, tHigh));
        assertTrue(high.onSample(1.0f, 0f, 9.81f, tHigh + STEP_NS));
    }

    @Test
    public void resetClearsCalibrationButPreservesLearnedBackoffLevel() {
        MotionDetector detector = new MotionDetector(MotionDetector.Sensitivity.HIGH);
        detector.setBackoffLevel(2);
        long t = calibrateFlat(detector);
        detector.reset();
        assertFalse(detector.isCalibrated());
        assertEquals(2, detector.getBackoffLevel());
        assertFalse(detector.onSample(0f, 9.81f, 0f, t + STEP_NS));
    }

    @Test
    public void parsesSensitivityKeysWithSafeDefault() {
        assertEquals(MotionDetector.Sensitivity.LOW, MotionDetector.Sensitivity.fromKey("low"));
        assertEquals(MotionDetector.Sensitivity.HIGH, MotionDetector.Sensitivity.fromKey("HIGH"));
        assertEquals(MotionDetector.Sensitivity.MEDIUM, MotionDetector.Sensitivity.fromKey("medium"));
        assertEquals(MotionDetector.Sensitivity.MEDIUM, MotionDetector.Sensitivity.fromKey(null));
        assertEquals(
                MotionDetector.Sensitivity.MEDIUM, MotionDetector.Sensitivity.fromKey("invalid"));
    }
}
