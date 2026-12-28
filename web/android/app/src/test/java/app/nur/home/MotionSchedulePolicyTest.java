package app.nur.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Calendar;
import java.util.TimeZone;
import org.junit.Test;

public class MotionSchedulePolicyTest {
    @Test
    public void quietHoursHandlesMidnightWraparoundAndSameDayWindows() {
        int start = 22 * 60; // 22:00
        int end = 7 * 60; // 07:00
        assertFalse(MotionSchedulePolicy.isInQuietHours(21 * 60 + 59, start, end));
        assertTrue(MotionSchedulePolicy.isInQuietHours(22 * 60, start, end));
        assertTrue(MotionSchedulePolicy.isInQuietHours(23 * 60 + 59, start, end));
        assertTrue(MotionSchedulePolicy.isInQuietHours(0, start, end));
        assertTrue(MotionSchedulePolicy.isInQuietHours(6 * 60 + 59, start, end));
        assertFalse(MotionSchedulePolicy.isInQuietHours(7 * 60, start, end));
        assertFalse(MotionSchedulePolicy.isInQuietHours(15 * 60, start, end));

        // Same-day quiet window 13:00..15:00
        assertFalse(MotionSchedulePolicy.isInQuietHours(12 * 60 + 59, 13 * 60, 15 * 60));
        assertTrue(MotionSchedulePolicy.isInQuietHours(13 * 60, 13 * 60, 15 * 60));
        assertTrue(MotionSchedulePolicy.isInQuietHours(14 * 60 + 59, 13 * 60, 15 * 60));
        assertFalse(MotionSchedulePolicy.isInQuietHours(15 * 60, 13 * 60, 15 * 60));

        // Empty window (start == end) is never quiet
        assertFalse(MotionSchedulePolicy.isInQuietHours(22 * 60, 22 * 60, 22 * 60));
    }

    @Test
    public void computesNextBoundaryAcrossMidnightWithoutDrift() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        Calendar c = Calendar.getInstance(utc);
        c.set(Calendar.MILLISECOND, 0);

        // Active evening 21:45 -> 22:00 same day (15 min)
        c.set(2026, Calendar.DECEMBER, 27, 21, 45, 0);
        long t1 = c.getTimeInMillis();
        assertEquals(
                15L * 60_000L,
                MotionSchedulePolicy.nextBoundaryEpochMs(t1, utc, 22 * 60, 7 * 60) - t1);

        // Quiet late night 22:30 -> 07:00 next day (8.5 hours)
        c.set(2026, Calendar.DECEMBER, 27, 22, 30, 0);
        long t2 = c.getTimeInMillis();
        assertEquals(
                (8L * 60L + 30L) * 60_000L,
                MotionSchedulePolicy.nextBoundaryEpochMs(t2, utc, 22 * 60, 7 * 60) - t2);

        // Quiet early morning 06:50 -> 07:00 same day (10 min)
        c.set(2026, Calendar.DECEMBER, 28, 6, 50, 0);
        long t3 = c.getTimeInMillis();
        assertEquals(
                10L * 60_000L,
                MotionSchedulePolicy.nextBoundaryEpochMs(t3, utc, 22 * 60, 7 * 60) - t3);

        // Exact boundary 07:00 is daytime -> next boundary is 22:00 same day (15 hours)
        c.set(2026, Calendar.DECEMBER, 28, 7, 0, 0);
        long t4 = c.getTimeInMillis();
        assertEquals(
                15L * 3600_000L,
                MotionSchedulePolicy.nextBoundaryEpochMs(t4, utc, 22 * 60, 7 * 60) - t4);

        assertEquals(-1L, MotionSchedulePolicy.nextBoundaryEpochMs(t4, utc, 600, 600));
    }

    @Test
    public void respectsScheduleChargingAndSystemStandbyEligibility() {
        // DAYTIME: allowed during day, blocked at night unless charging && !quietHoursWhileCharging
        assertTrue(
                MotionSchedulePolicy.isMotionWakeAllowedNow(
                        MotionSchedulePolicy.MotionWakeSchedule.DAYTIME, false, false, true));
        assertFalse(
                MotionSchedulePolicy.isMotionWakeAllowedNow(
                        MotionSchedulePolicy.MotionWakeSchedule.DAYTIME, true, false, true));
        assertFalse(
                MotionSchedulePolicy.isMotionWakeAllowedNow(
                        MotionSchedulePolicy.MotionWakeSchedule.DAYTIME, true, true, true));
        assertTrue(
                MotionSchedulePolicy.isMotionWakeAllowedNow(
                        MotionSchedulePolicy.MotionWakeSchedule.DAYTIME, true, true, false));

        // ALWAYS and OFF
        assertTrue(
                MotionSchedulePolicy.isMotionWakeAllowedNow(
                        MotionSchedulePolicy.MotionWakeSchedule.ALWAYS, true, false, true));
        assertFalse(
                MotionSchedulePolicy.isMotionWakeAllowedNow(
                        MotionSchedulePolicy.MotionWakeSchedule.OFF, false, true, false));

        // SYSTEM standby always stops hardware trigger service
        assertFalse(
                MotionSchedulePolicy.shouldKeepWakeServiceActive(
                        MotionSchedulePolicy.MotionWakeSchedule.ALWAYS, true, false, true, false));
        assertTrue(
                MotionSchedulePolicy.shouldKeepWakeServiceActive(
                        MotionSchedulePolicy.MotionWakeSchedule.DAYTIME, false, false, false, true));
    }

    @Test
    public void cooldownRemainingGuardsAgainstRebootElapsedRealtimeLockout() {
        assertEquals(0L, MotionSchedulePolicy.cooldownDurationForFalseWakes(0));
        assertEquals(10_000L, MotionSchedulePolicy.cooldownDurationForFalseWakes(1));
        assertEquals(30_000L, MotionSchedulePolicy.cooldownDurationForFalseWakes(2));
        assertEquals(300_000L, MotionSchedulePolicy.cooldownDurationForFalseWakes(3));
        assertEquals(300_000L, MotionSchedulePolicy.cooldownDurationForFalseWakes(5));

        // Normal in-flight cooldown
        assertEquals(120_000L, MotionSchedulePolicy.remainingCooldownMs(500_000L, 380_000L));
        // Already expired
        assertEquals(0L, MotionSchedulePolicy.remainingCooldownMs(500_000L, 500_000L));
        assertEquals(0L, MotionSchedulePolicy.remainingCooldownMs(500_000L, 600_000L));

        // Pre-reboot uptime was 5 hours (18_000_000 ms), reboot reset elapsedRealtime to 20_000 ms:
        // remaining would look like ~5 hours (> MAX_COOLDOWN_MS = 5 min), must return 0L!
        assertEquals(0L, MotionSchedulePolicy.remainingCooldownMs(18_300_000L, 20_000L));
    }

    @Test
    public void recentMotionWakeCheckIsRebootSafe() {
        assertTrue(MotionSchedulePolicy.isRecentMotionWake(100_000L, 100_250L, 5_000L));
        assertFalse(MotionSchedulePolicy.isRecentMotionWake(100_000L, 106_000L, 5_000L));
        // Post-reboot: nowElapsed < lastMotionWakeElapsed
        assertFalse(MotionSchedulePolicy.isRecentMotionWake(10_000_000L, 15_000L, 5_000L));
        assertFalse(MotionSchedulePolicy.isRecentMotionWake(0L, 15_000L, 5_000L));
    }

    @Test
    public void parsesScheduleKeysWithSafeDaytimeDefault() {
        assertEquals(
                MotionSchedulePolicy.MotionWakeSchedule.DAYTIME,
                MotionSchedulePolicy.MotionWakeSchedule.fromKey("daytime"));
        assertEquals(
                MotionSchedulePolicy.MotionWakeSchedule.ALWAYS,
                MotionSchedulePolicy.MotionWakeSchedule.fromKey("ALWAYS"));
        assertEquals(
                MotionSchedulePolicy.MotionWakeSchedule.OFF,
                MotionSchedulePolicy.MotionWakeSchedule.fromKey("off"));
        assertEquals(
                MotionSchedulePolicy.MotionWakeSchedule.DAYTIME,
                MotionSchedulePolicy.MotionWakeSchedule.fromKey(null));
        assertEquals(
                MotionSchedulePolicy.MotionWakeSchedule.DAYTIME,
                MotionSchedulePolicy.MotionWakeSchedule.fromKey("unknown"));
    }
}
