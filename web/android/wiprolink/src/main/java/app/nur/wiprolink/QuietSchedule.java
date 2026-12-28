package app.nur.wiprolink;

import java.util.Calendar;
import java.util.TimeZone;

/** Pure wall-clock quiet-hours schedule math for optional overnight MQTT sleep. */
final class QuietSchedule {
    static final int DEFAULT_START_MINUTES = 22 * 60; // 22:00
    static final int DEFAULT_END_MINUTES = 7 * 60;    // 07:00
    static final int MINUTES_PER_DAY = 24 * 60;

    private QuietSchedule() {}

    static int clampMinutes(int minutes) {
        if (minutes < 0) return 0;
        return minutes % MINUTES_PER_DAY;
    }

    static boolean isInQuietHours(int nowMinutes, int startMinutes, int endMinutes) {
        int now = clampMinutes(nowMinutes);
        int start = clampMinutes(startMinutes);
        int end = clampMinutes(endMinutes);
        if (start == end) return false;
        if (start < end) {
            return now >= start && now < end;
        }
        return now >= start || now < end;
    }

    static boolean isInQuietHours(long nowEpochMs, TimeZone tz, int startMinutes, int endMinutes) {
        Calendar cal = Calendar.getInstance(tz != null ? tz : TimeZone.getDefault());
        cal.setTimeInMillis(nowEpochMs);
        int nowMinutes = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        return isInQuietHours(nowMinutes, startMinutes, endMinutes);
    }

    /**
     * Computes the next wall-clock boundary timestamp (in epoch ms) when quiet-hours state flips.
     * Returns {@code -1L} when start equals end (no active quiet window).
     */
    static long nextBoundaryEpochMs(long nowEpochMs, TimeZone tz, int startMinutes, int endMinutes) {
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
}
