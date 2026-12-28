package app.nur.wiprolink;

import java.util.Arrays;
import java.util.List;

/**
 * The basic MQTT light schema sends zero or more values, then ON. Consume the
 * fields only within this session and this short burst, never as a pending job.
 */
final class PanelCommand {
    static final int WARM = 2700;
    static final int COOL = 6500;
    static final String WHITE = "White";
    static final List<String> MODES = Arrays.asList(WHITE, "Good Night", "Reading", "Working", "Leisure");

    final boolean on;
    final int brightness;
    final int kelvin;
    final String mode;

    private PanelCommand(boolean on, int brightness, int kelvin, String mode) {
        this.on = on;
        this.brightness = brightness;
        this.kelvin = kelvin;
        this.mode = mode;
    }

    static PanelCommand power(boolean on) {
        return new PanelCommand(on, 0, 0, null);
    }

    boolean adjustment() { return brightness > 0 || kelvin > 0 || mode != null; }
    boolean scene() { return mode != null && !WHITE.equals(mode); }

    static final class Decoder {
        private long started = -1;
        private int brightness;
        private int kelvin;
        private String mode;

        PanelCommand consume(String raw, long now) {
            if (started >= 0 && (now - started > 650 || now < started)) reset();
            if ("OFF".equals(raw)) {
                reset();
                return power(false);
            }
            if ("ON".equals(raw)) {
                PanelCommand value = new PanelCommand(true, brightness, kelvin, mode);
                reset();
                return value;
            }
            if (started < 0) started = now;
            if (raw != null && raw.matches("B:([1-9][0-9]?|100)")) {
                brightness = Integer.parseInt(raw.substring(2));
            } else if (raw != null && raw.matches("K:[0-9]{4}")) {
                int value = Integer.parseInt(raw.substring(2));
                if (value >= WARM && value <= COOL) {
                    kelvin = value;
                    mode = null;
                } else reset();
            } else if (raw != null && raw.startsWith("E:") && MODES.contains(raw.substring(2))) {
                mode = raw.substring(2);
                kelvin = 0;
            } else reset();
            return null;
        }

        private void reset() {
            started = -1;
            brightness = kelvin = 0;
            mode = null;
        }
    }
}
