package app.nur.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AmbientLightEngineTest {
    @Test
    public void perceptualBrightnessCurveIsComfortableIndoorsAndFullInDaylight() {
        float dark0 =
                AmbientLightEngine.computeBrightness(
                        0f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float dim5 =
                AmbientLightEngine.computeBrightness(
                        5f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float lamp20 =
                AmbientLightEngine.computeBrightness(
                        20f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float soft50 =
                AmbientLightEngine.computeBrightness(
                        50f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float room150 =
                AmbientLightEngine.computeBrightness(
                        150f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float day300 =
                AmbientLightEngine.computeBrightness(
                        300f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float window500 =
                AmbientLightEngine.computeBrightness(
                        500f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float sun1000 =
                AmbientLightEngine.computeBrightness(
                        1000f, AmbientLightEngine.BrightnessLevel.BALANCED);
        float full2000 =
                AmbientLightEngine.computeBrightness(
                        2000f, AmbientLightEngine.BrightnessLevel.BALANCED);

        assertEquals(0.080f, dark0, 0.005f);
        assertEquals(0.261f, dim5, 0.01f);
        assertEquals(0.413f, lamp20, 0.01f);
        assertEquals(0.527f, soft50, 0.01f);
        assertEquals(0.671f, room150, 0.01f);
        assertEquals(0.766f, day300, 0.01f);
        assertEquals(0.837f, window500, 0.01f);
        assertEquals(0.934f, sun1000, 0.01f);
        assertEquals(1.000f, full2000, 0.005f);

        assertTrue(
                dark0 < dim5
                        && dim5 < lamp20
                        && lamp20 < soft50
                        && soft50 < room150
                        && room150 < day300
                        && day300 < window500
                        && window500 < sun1000
                        && sun1000 < full2000);

        // Presets give clear separation across dim and bright rooms.
        float dimAt50 =
                AmbientLightEngine.computeBrightness(50f, AmbientLightEngine.BrightnessLevel.DIM);
        float brightAt50 =
                AmbientLightEngine.computeBrightness(
                        50f, AmbientLightEngine.BrightnessLevel.BRIGHT);
        assertEquals(0.398f, dimAt50, 0.01f);
        assertEquals(0.649f, brightAt50, 0.01f);
        assertTrue(dimAt50 < soft50 && soft50 < brightAt50);

        float dimMax =
                AmbientLightEngine.computeBrightness(5000f, AmbientLightEngine.BrightnessLevel.DIM);
        float brightMin =
                AmbientLightEngine.computeBrightness(0f, AmbientLightEngine.BrightnessLevel.BRIGHT);
        assertEquals(0.80f, dimMax, 0.005f);
        assertTrue(dimMax <= AmbientLightEngine.BrightnessLevel.DIM.maxBrightness + 0.001f);
        assertTrue(brightMin >= 0.14f && brightMin <= 0.18f);
    }

    @Test
    public void userBrightnessOffsetAdjustsAndClampsCleanly() {
        float base50 =
                AmbientLightEngine.computeBrightness(
                        50f, AmbientLightEngine.BrightnessLevel.BALANCED, 0);
        float plus15 =
                AmbientLightEngine.computeBrightness(
                        50f, AmbientLightEngine.BrightnessLevel.BALANCED, 15);
        float minus15 =
                AmbientLightEngine.computeBrightness(
                        50f, AmbientLightEngine.BrightnessLevel.BALANCED, -15);
        assertEquals(base50 + 0.15f, plus15, 0.005f);
        assertEquals(base50 - 0.15f, minus15, 0.005f);

        // Out-of-range offsets clamp to [-20, +20] and final brightness stays within [0.05, 1.0].
        float clampedNeg =
                AmbientLightEngine.computeBrightness(
                        0f, AmbientLightEngine.BrightnessLevel.BALANCED, -50);
        float clampedPos =
                AmbientLightEngine.computeBrightness(
                        1000f, AmbientLightEngine.BrightnessLevel.BALANCED, 50);
        assertEquals(0.05f, clampedNeg, 0.002f);
        assertEquals(1.00f, clampedPos, 0.002f);

        assertEquals(-20, AmbientLightEngine.clampOffsetPercent(-99));
        assertEquals(20, AmbientLightEngine.clampOffsetPercent(99));
        assertEquals(10, AmbientLightEngine.clampManualPercent(0));
        assertEquals(100, AmbientLightEngine.clampManualPercent(150));
    }

    @Test
    public void crossApiWindowBrightnessMatchesApi26DirectAndApi28PlusHlg() {
        // API 26 (Galaxy S7 edge / Android 8.0): perceptual slider value passes directly.
        assertEquals(0.08f, AmbientLightEngine.toWindowBrightness(0.08f, 26), 0.001f);
        assertEquals(0.527f, AmbientLightEngine.toWindowBrightness(0.527f, 26), 0.001f);
        assertEquals(0.766f, AmbientLightEngine.toWindowBrightness(0.766f, 27), 0.001f);
        assertEquals(1.00f, AmbientLightEngine.toWindowBrightness(1.00f, 26), 0.001f);

        // API 28+ (Android 9+ linear window brightness): converts via AOSP HLG with 0.02f floor.
        assertEquals(0.02f, AmbientLightEngine.toWindowBrightness(0.08f, 28), 0.001f);
        assertEquals(0.057f, AmbientLightEngine.toWindowBrightness(0.413f, 28), 0.005f);
        assertEquals(0.093f, AmbientLightEngine.toWindowBrightness(0.527f, 30), 0.005f);
        assertEquals(0.179f, AmbientLightEngine.toWindowBrightness(0.671f, 34), 0.005f);
        assertEquals(0.287f, AmbientLightEngine.toWindowBrightness(0.766f, 36), 0.01f);
        assertEquals(0.700f, AmbientLightEngine.toWindowBrightness(0.934f, 36), 0.015f);
        assertEquals(1.000f, AmbientLightEngine.toWindowBrightness(1.000f, 36), 0.005f);
    }

    @Test
    public void wakePreloadRespectsFreshnessAndNeverGlaresAfterLongSleep() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        assertEquals(0.22f, engine.getWakePreloadBrightness(1_000L), 0.01f);

        // Daytime reading at t = 1 s.
        engine.onLuxSample(2000f, 1_000L);
        engine.resetForWake();

        // Fresh wake (< 5 min): capped at 0.45f (not blinding, not crushed to 0.16f).
        float freshPreload = engine.getWakePreloadBrightness(60_000L);
        assertEquals(AmbientLightEngine.MAX_WAKE_PRELOAD_BRIGHTNESS, freshPreload, 0.005f);

        // Stale wake (>= 5 min, e.g. waking in a dark bedroom hours later): capped at 0.22f.
        float stalePreload = engine.getWakePreloadBrightness(1_000L + 6 * 60_000L);
        assertEquals(AmbientLightEngine.STALE_WAKE_PRELOAD_CAP, stalePreload, 0.005f);
    }

    @Test
    public void postWakeUpwardWindowRecoversImmediatelyFromHandShadowAndColdZero() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);

        // Wake tap casts hand shadow (15 lx) or sensor emits cold-start 0 lx on first sample.
        AmbientLightEngine.SampleResult shadowed = engine.onLuxSample(15f, 1_000L);
        assertTrue(shadowed.brightnessChanged);
        assertEquals(AmbientLightEngine.THEME_DARK, shadowed.resolvedTheme);

        // 300 ms later hand lifts off bezel in a 150 lx room -> recovers immediately (0 ms dwell).
        AmbientLightEngine.SampleResult recovered = engine.onLuxSample(150f, 1_300L);
        assertTrue("Post-wake upward recovery should commit immediately", recovered.brightnessChanged);
        assertEquals(
                AmbientLightEngine.computeBrightness(
                        150f, AmbientLightEngine.BrightnessLevel.BALANCED),
                recovered.targetBrightness,
                0.01f);
        assertEquals(AmbientLightEngine.THEME_LIGHT, recovered.resolvedTheme);
        assertTrue(recovered.themeChanged);
    }

    @Test
    public void calmAdaptiveBrightnessIgnoresModerateRoomShiftsAndBriefShadows() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        AmbientLightEngine.SampleResult first = engine.onLuxSample(120f, 1_000L);
        assertTrue(first.brightnessChanged);

        // Typical leaning/angle lux variations stay inside the 4% up / 7% down deadband.
        long t = 1_400L;
        for (float lux : new float[] {95f, 90f, 110f, 145f, 130f, 100f}) {
            AmbientLightEngine.SampleResult r = engine.onLuxSample(lux, t);
            assertFalse("Brightness should remain calm at " + lux + " lx", r.brightnessChanged);
            t += 400L;
        }

        // Brief 2-second shadow (120 -> 5 lx then back) must NOT dim (requires 3.5 s dim dwell).
        for (int i = 0; i < 10; i++) {
            AmbientLightEngine.SampleResult r = engine.onLuxSample(5f, t);
            assertFalse("Brief shadow must not cause brightness dimming", r.brightnessChanged);
            t += 200L;
        }
        AmbientLightEngine.SampleResult back = engine.onLuxSample(120f, t);
        assertFalse(back.brightnessChanged);
    }

    @Test
    public void emaTailConvergesFullyToTargetWithoutDeadbandStall() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        AmbientLightEngine.SampleResult start = engine.onLuxSample(10f, 1_000L);
        assertTrue(start.brightnessChanged);

        float expected100 =
                AmbientLightEngine.computeBrightness(
                        100f, AmbientLightEngine.BrightnessLevel.BALANCED);

        // Continuous 600 ms samples at 100 lx after the 2 s post-wake window.
        float latestApplied = start.targetBrightness;
        long t = 5_000L;
        for (int i = 0; i < 15; i++) {
            AmbientLightEngine.SampleResult r = engine.onLuxSample(100f, t);
            latestApplied = r.targetBrightness;
            t += 600L;
        }
        assertEquals(
                "Brightness must converge all the way to 100 lx target without stalling short",
                expected100,
                latestApplied,
                0.015f);
    }

    @Test
    public void onChangeSensorStepConvergesViaDwellTicksWithoutFreezing() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        engine.onLuxSample(10f, 1_000L);
        // Recent sample right before step makes initial EMA alpha small (0.105).
        engine.onLuxSample(10f, 5_000L);
        AmbientLightEngine.SampleResult step = engine.onLuxSample(150f, 5_100L);
        assertTrue(
                "On-change sensor step must schedule convergence tick even if initial delta < 4%",
                step.pendingDwellMs > 0L);

        float expected150 =
                AmbientLightEngine.computeBrightness(
                        150f, AmbientLightEngine.BrightnessLevel.BALANCED);
        long now = 5_100L;
        AmbientLightEngine.SampleResult last = step;
        for (int guard = 0; guard < 40 && last.pendingDwellMs > 0L; guard++) {
            now += last.pendingDwellMs;
            last = engine.onDwellTick(now);
        }
        assertEquals(
                "On-change sensor must converge to 150 lx via dwell ticks",
                expected150,
                last.targetBrightness,
                0.015f);
        assertEquals(AmbientLightEngine.THEME_LIGHT, last.resolvedTheme);
        assertEquals("Ticks must terminate cleanly once converged", 0L, last.pendingDwellMs);
    }

    @Test
    public void asymmetricBrightnessDwellBrightensFasterThanItDims() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        AmbientLightEngine.SampleResult initial = engine.onLuxSample(10f, 1_000L);
        assertTrue(initial.brightnessChanged);

        // Turn room lights on to 300 lx: waits for brief upward dwell (~0.35 s) rather than jumping instantly.
        long t = 5_000L;
        boolean brightened = false;
        long brightenedAt = -1L;
        for (int i = 0; i < 20; i++) {
            AmbientLightEngine.SampleResult r = engine.onLuxSample(300f, t);
            if (r.brightnessChanged) {
                brightened = true;
                brightenedAt = t;
                assertTrue(r.targetBrightness > initial.targetBrightness + 0.15f);
                break;
            }
            t += 200L;
        }
        assertTrue("Sustained room brightening should update brightness", brightened);
        assertTrue(
                "Brightening should wait for brief dwell (~0.35 s+)",
                brightenedAt >= 5_000L + AmbientLightEngine.BRIGHTNESS_UP_DWELL_MS);
        assertTrue(
                "Brightening should respond quickly (< 1.0 s)",
                brightenedAt <= 5_000L + 1_000L);

        // Turn room lights off to 2 lx: must NOT dim until 3.5 s dwell completes.
        long dimStart = brightenedAt + 3_000L;
        t = dimStart;
        boolean dimmed = false;
        long dimmedAt = -1L;
        for (int i = 0; i < 35; i++) {
            AmbientLightEngine.SampleResult r = engine.onLuxSample(2f, t);
            if (r.brightnessChanged) {
                dimmed = true;
                dimmedAt = t;
                break;
            }
            t += 250L;
        }
        assertTrue("Sustained darkness should eventually dim smoothly", dimmed);
        assertTrue(
                "Dimming should wait at least 3.5 s dwell",
                dimmedAt >= dimStart + AmbientLightEngine.BRIGHTNESS_DOWN_DWELL_MS);
    }

    @Test
    public void touchShadowGuardFreezesDimmingAtAnyRoomBrightness() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        AmbientLightEngine.SampleResult lit = engine.onLuxSample(200f, 1_000L);
        assertTrue(lit.brightnessChanged);

        // User taps the screen; hand casts shadow dropping lux from 200 -> 40 lx for 2 s.
        engine.onUserTouch(5_000L);
        for (long t = 5_200L; t <= 7_000L; t += 300L) {
            AmbientLightEngine.SampleResult r = engine.onLuxSample(40f, t);
            assertFalse("Hand shadow during touch must not dim brightness", r.brightnessChanged);
            assertFalse("Hand shadow during touch must not darken theme", r.themeChanged);
        }
    }

    @Test
    public void hysteresisPreventsThemeOscillationAcrossIndoorMidband() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        AmbientLightEngine.SampleResult initial = engine.onLuxSample(8f, 1_000L);
        assertEquals(AmbientLightEngine.THEME_DARK, initial.resolvedTheme);

        // Midband (45 lx < 65 lx) must stay obsidian indefinitely (AMOLED battery preservation).
        AmbientLightEngine.SampleResult mid1 = engine.onLuxSample(45f, 10_000L);
        assertEquals(AmbientLightEngine.THEME_DARK, mid1.resolvedTheme);
        assertFalse(mid1.themeChanged);

        // Bright room light (200 lx) transitions to limestone after 2.0 s dwell (even on-change).
        long t = 20_000L;
        AmbientLightEngine.SampleResult step = engine.onLuxSample(200f, t);
        assertEquals(AmbientLightEngine.THEME_DARK, step.resolvedTheme);
        assertTrue(step.pendingDwellMs > 0L);

        AmbientLightEngine.SampleResult tick1 = engine.onDwellTick(t + 1_600L);
        assertEquals(AmbientLightEngine.THEME_DARK, tick1.resolvedTheme);

        AmbientLightEngine.SampleResult committed = engine.onDwellTick(t + 2_200L);
        assertEquals(AmbientLightEngine.THEME_LIGHT, committed.resolvedTheme);
        assertTrue(committed.themeChanged);

        // Dimming into midband (35 lx > 20 lx) stays limestone.
        AmbientLightEngine.SampleResult mid2 = engine.onLuxSample(35f, t + 10_000L);
        assertEquals(AmbientLightEngine.THEME_LIGHT, mid2.resolvedTheme);
        assertFalse(mid2.themeChanged);
    }

    @Test
    public void wakeSnapImmediatelyAdaptsToChangedRoomLighting() {
        AmbientLightEngine engine =
                new AmbientLightEngine(AmbientLightEngine.BrightnessLevel.BALANCED);
        assertEquals(AmbientLightEngine.THEME_LIGHT, engine.onLuxSample(300f, 1_000L).resolvedTheme);

        engine.resetForWake();
        AmbientLightEngine.SampleResult wakeDark = engine.onLuxSample(2f, 50_000L);
        assertEquals(AmbientLightEngine.THEME_DARK, wakeDark.resolvedTheme);
        assertTrue(wakeDark.themeChanged);
        assertTrue(wakeDark.brightnessChanged);
        assertTrue(wakeDark.targetBrightness <= 0.22f);

        engine.resetForWake();
        AmbientLightEngine.SampleResult wakeBright = engine.onLuxSample(250f, 90_000L);
        assertEquals(AmbientLightEngine.THEME_LIGHT, wakeBright.resolvedTheme);
        assertTrue(wakeBright.themeChanged);
        assertTrue(wakeBright.brightnessChanged);
        assertTrue(wakeBright.targetBrightness >= 0.70f);
    }

    @Test
    public void preDimAndManualSystemModesBehaveAsDesigned() {
        assertEquals(0.05f, AmbientLightEngine.computePreDimBrightness(0.08f), 0.002f);
        assertEquals(0.18f, AmbientLightEngine.computePreDimBrightness(0.67f), 0.002f);
        assertEquals(0.126f, AmbientLightEngine.computePreDimBrightness(0.30f), 0.005f);
        assertTrue(AmbientLightEngine.shouldSkipPreDim(10_000L));
        assertFalse(AmbientLightEngine.shouldSkipPreDim(20_000L));

        AmbientLightEngine manual =
                new AmbientLightEngine(
                        AmbientLightEngine.BrightnessMode.MANUAL,
                        AmbientLightEngine.BrightnessLevel.BALANCED,
                        0,
                        75);
        assertEquals(0.75f, manual.getManualBrightness(), 0.001f);
        assertEquals(0.75f, manual.getWakePreloadBrightness(1_000L), 0.001f);
        assertEquals(0.75f, manual.recomputeCurrentBrightness(1_000L), 0.001f);

        assertEquals(
                AmbientLightEngine.BrightnessMode.MANUAL,
                AmbientLightEngine.BrightnessMode.fromKey("manual"));
        assertEquals(
                AmbientLightEngine.BrightnessMode.SYSTEM,
                AmbientLightEngine.BrightnessMode.fromKey("SYSTEM"));
        assertEquals(
                AmbientLightEngine.BrightnessMode.ADAPTIVE,
                AmbientLightEngine.BrightnessMode.fromKey(null));
        assertEquals(
                AmbientLightEngine.BrightnessMode.ADAPTIVE,
                AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(true));
        assertEquals(
                AmbientLightEngine.BrightnessMode.SYSTEM,
                AmbientLightEngine.BrightnessMode.fromLegacyAdaptive(false));
    }

    @Test
    public void parsesBrightnessLevelsAndDescribesConditionsCleanly() {
        assertEquals(
                AmbientLightEngine.BrightnessLevel.DIM,
                AmbientLightEngine.BrightnessLevel.fromKey("dim"));
        assertEquals(
                AmbientLightEngine.BrightnessLevel.BRIGHT,
                AmbientLightEngine.BrightnessLevel.fromKey("BRIGHT"));
        assertEquals(
                AmbientLightEngine.BrightnessLevel.BALANCED,
                AmbientLightEngine.BrightnessLevel.fromKey(null));
        assertEquals("Dark", AmbientLightEngine.describeCondition(1f));
        assertEquals("Dim", AmbientLightEngine.describeCondition(12f));
        assertEquals("Soft", AmbientLightEngine.describeCondition(45f));
        assertEquals("Lit", AmbientLightEngine.describeCondition(150f));
        assertEquals("Bright", AmbientLightEngine.describeCondition(500f));
    }
}
