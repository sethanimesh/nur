package app.nur.home;

import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Pure, deterministic quiet-hours schedule, reboot-safe cooldown, and motion-wake eligibility math.
 */
public final class MotionSchedulePolicy {
    public enum MotionWakeSchedule {
        DAYTIME("daytime"),
        ALWAYS("always"),
        OFF("off");

        public final String key;

        MotionWakeSchedule(String key) {
            this.key = key;
        }

        public static MotionWakeSchedule fromKey(String key) {
            if (key == null) return DAYTIME;
            switch (key.trim().toLowerCase(Locale.US)) {
                case "always":
                    return ALWAYS;
                case "off":
                    return OFF;
                default:
                    return DAYTIME;
            }
        }
    }

    public static final int DEFAULT_QUIET_START_MINUTES = 22 * 60; // 22:00
    public static final int DEFAULT_QUIET_END_MINUTES = 7 * 60; // 07:00
    public static final int MINUTES_PER_DAY = 24 * 60;

    static final long COOLDOWN_AFTER_1_FALSE_WAKE_MS = 10_000L;
    static final long COOLDOWN_AFTER_2_FALSE_WAKES_MS = 30_000L;
    static final long COOLDOWN_AFTER_3_FALSE_WAKES_MS = 300_000L;
    static final long MAX_COOLDOWN_MS = COOLDOWN_AFTER_3_FALSE_WAKES_MS;

    private MotionSchedulePolicy() {}

    public static int clampMinutes(int minutes) {
        if (minutes < 0) return 0;
        return minutes % MINUTES_PER_DAY;
    }

    /** Returns true when {@code nowMinutes} falls inside {@code [startMinutes, endMinutes)}. */
    public static boolean isInQuietHours(int nowMinutes, int startMinutes, int endMinutes) {
        int now = clampMinutes(nowMinutes);
        int start = clampMinutes(startMinutes);
        int end = clampMinutes(endMinutes);
        if (start == end) return false;
        if (start < end) {
            return now >= start && now < end;
        }
        return now >= start || now < end;
    }

    public static boolean isInQuietHours(
            long nowEpochMs, TimeZone tz, int startMinutes, int endMinutes) {
        Calendar cal = Calendar.getInstance(tz != null ? tz : TimeZone.getDefault());
        cal.setTimeInMillis(nowEpochMs);
        int nowMinutes = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        return isInQuietHours(nowMinutes, startMinutes, endMinutes);
    }

    /**
     * Computes the next wall-clock boundary (in epoch ms) when quiet hours start or end.
     * Returns {@code -1L} when start equals end (no quiet window).
     */
    public static long nextBoundaryEpochMs(
            long nowEpochMs, TimeZone tz, int startMinutes, int endMinutes) {
        int start = clampMinutes(startMinutes);
        int end = clampMinutes(endMinutes);
        if (start == end) return -1L;

        TimeZone zone = tz != null ? tz : TimeZone.getDefault();
        boolean currentlyQuiet = isInQuietHours(nowEpochMs, zone, start, end);
        int targetMinutes = currentlyQuiet ? end : start;

        Calendar next = Calendar.getInstance(zone);
        next.setTimeInMillis(nowEpochMs);
        next.set(Calendar.HOUR_OF_DAY, targetMinutes / 60);
        next.set(Calendar.MINUTE, targetMinutes % 60);
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        if (next.getTimeInMillis() <= nowEpochMs) {
            next.add(Calendar.DAY_OF_YEAR, 1);
            next.set(Calendar.HOUR_OF_DAY, targetMinutes / 60);
            next.set(Calendar.MINUTE, targetMinutes % 60);
            next.set(Calendar.SECOND, 0);
            next.set(Calendar.MILLISECOND, 0);
        }
        return next.getTimeInMillis();
    }

    /** Returns true when motion wake (software or hardware) is allowed right now. */
    public static boolean isMotionWakeAllowedNow(
            MotionWakeSchedule schedule,
            boolean inQuietHours,
            boolean isCharging,
            boolean quietHoursWhileCharging) {
        if (schedule == null || schedule == MotionWakeSchedule.OFF) return false;
        if (schedule == MotionWakeSchedule.ALWAYS) return true;
        if (!inQuietHours) return true;
        return isCharging && !quietHoursWhileCharging;
    }

    /** Returns true when the background hardware-trigger service should be running right now. */
    public static boolean shouldKeepWakeServiceActive(
            MotionWakeSchedule schedule,
            boolean isSystemStandby,
            boolean inQuietHours,
            boolean isCharging,
            boolean quietHoursWhileCharging) {
        if (isSystemStandby) return false;
        return isMotionWakeAllowedNow(
                schedule, inQuietHours, isCharging, quietHoursWhileCharging);
    }

    public static long cooldownDurationForFalseWakes(int consecutiveFalseWakes) {
        if (consecutiveFalseWakes <= 0) return 0L;
        if (consecutiveFalseWakes == 1) return COOLDOWN_AFTER_1_FALSE_WAKE_MS;
        if (consecutiveFalseWakes == 2) return COOLDOWN_AFTER_2_FALSE_WAKES_MS;
        return COOLDOWN_AFTER_3_FALSE_WAKES_MS;
    }

    /**
     * Reboot-safe remaining cooldown computation.
     *
     * <p>If a persisted {@code elapsedRealtime} deadline exceeds {@link #MAX_COOLDOWN_MS} into the
     * future (which happens after a reboot resets the monotonic clock), it is treated as expired so
     * motion wake can never stay silently locked out after a restart.
     */
    public static long remainingCooldownMs(long cooldownUntilElapsedMs, long nowElapsedMs) {
        if (cooldownUntilElapsedMs <= 0L || nowElapsedMs < 0L) return 0L;
        long remaining = cooldownUntilElapsedMs - nowElapsedMs;
        if (remaining <= 0L || remaining > MAX_COOLDOWN_MS) {
            return 0L;
        }
        return remaining;
    }

    /** Returns true when a persisted motion-wake elapsed timestamp is recent and reboot-safe. */
    public static boolean isRecentMotionWake(
            long lastMotionWakeElapsedMs, long nowElapsedMs, long maxAgeMs) {
        if (lastMotionWakeElapsedMs <= 0L || nowElapsedMs < lastMotionWakeElapsedMs) {
            return false;
        }
        return (nowElapsedMs - lastMotionWakeElapsedMs) <= maxAgeMs;
    }
}
