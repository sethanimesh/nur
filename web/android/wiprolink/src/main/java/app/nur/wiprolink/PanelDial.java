package app.nur.wiprolink;

/** Geometry relative to Wipro's own dial and slider bounds, independent of phone resolution. */
final class PanelDial {
    private static final double HALF_SWEEP = Math.toRadians(137);
    private static final int SPAN = PanelCommand.COOL - PanelCommand.WARM;

    static double angle(int kelvin) {
        if (kelvin < PanelCommand.WARM || kelvin > PanelCommand.COOL) {
            throw new IllegalArgumentException("White temperature outside panel range");
        }
        return (2.0 * (kelvin - PanelCommand.WARM) / SPAN - 1.0) * HALF_SWEEP;
    }

    static int kelvin(double dx, double dy) {
        double angle = Math.atan2(dx, -dy);
        if (Math.abs(angle) > HALF_SWEEP + 0.06 || Math.hypot(dx, dy) < 1) return 0;
        double bounded = Math.max(-1, Math.min(1, angle / HALF_SWEEP));
        return PanelCommand.WARM + (int) Math.round((bounded + 1) * SPAN / 2);
    }

    static float position(int brightness) {
        if (brightness < 1 || brightness > 100) throw new IllegalArgumentException("Invalid brightness");
        float inset = 0.005f;
        return inset + (1 - 2 * inset) * (brightness - 1) / 99f;
    }

    private PanelDial() {}
}
