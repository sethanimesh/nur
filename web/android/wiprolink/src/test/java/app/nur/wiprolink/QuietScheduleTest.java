package app.nur.wiprolink;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

import static org.junit.Assert.*;

public class QuietScheduleTest {
    @Test public void handlesOvernightWraparoundWindow() {
        int start = 22 * 60; // 22:00
        int end = 7 * 60;    // 07:00
        assertFalse(QuietSchedule.isInQuietHours(21 * 60 + 59, start, end));
        assertTrue(QuietSchedule.isInQuietHours(22 * 60, start, end));
        assertTrue(QuietSchedule.isInQuietHours(23 * 60 + 59, start, end));
        assertTrue(QuietSchedule.isInQuietHours(0, start, end));
        assertTrue(QuietSchedule.isInQuietHours(6 * 60 + 59, start, end));
        assertFalse(QuietSchedule.isInQuietHours(7 * 60, start, end));
        assertFalse(QuietSchedule.isInQuietHours(14 * 60, start, end));
    }

    @Test public void handlesSameDayAndEmptyWindows() {
        assertTrue(QuietSchedule.isInQuietHours(13 * 60, 12 * 60, 15 * 60));
        assertFalse(QuietSchedule.isInQuietHours(11 * 60 + 59, 12 * 60, 15 * 60));
        assertFalse(QuietSchedule.isInQuietHours(15 * 60, 12 * 60, 15 * 60));
        assertFalse(QuietSchedule.isInQuietHours(12 * 60, 12 * 60, 12 * 60));
    }

    @Test public void computesNextBoundaryAcrossMidnight() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        Calendar c = Calendar.getInstance(utc);

        // At 21:30 -> next boundary is 22:00 same day (30 min later)
        c.set(2026, Calendar.DECEMBER, 27, 21, 30, 0);
        c.set(Calendar.MILLISECOND, 0);
        long now1 = c.getTimeInMillis();
        long next1 = QuietSchedule.nextBoundaryEpochMs(now1, utc, 22 * 60, 7 * 60);
        assertEquals(30L * 60_000L, next1 - now1);

        // At 23:00 -> next boundary is 07:00 next day (8 hours later)
        c.set(2026, Calendar.DECEMBER, 27, 23, 0, 0);
        long now2 = c.getTimeInMillis();
        long next2 = QuietSchedule.nextBoundaryEpochMs(now2, utc, 22 * 60, 7 * 60);
        assertEquals(8L * 3600_000L, next2 - now2);

        // At 06:15 -> next boundary is 07:00 same day (45 min later)
        c.set(2026, Calendar.DECEMBER, 28, 6, 15, 0);
        long now3 = c.getTimeInMillis();
        long next3 = QuietSchedule.nextBoundaryEpochMs(now3, utc, 22 * 60, 7 * 60);
        assertEquals(45L * 60_000L, next3 - now3);

        // Equal start/end -> no boundary
        assertEquals(-1L, QuietSchedule.nextBoundaryEpochMs(now3, utc, 600, 600));
    }
}
