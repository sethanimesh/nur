package app.nur.wiprolink;

import java.util.List;

/** The only two manual Wipro scenes provisioned for this link, in either order. */
final class PanelScenes {
    static final String ON = "Panel On";
    static final String OFF = "Panel Off";

    static int index(List<String> labels, boolean on) {
        if (labels.size() != 2 || !labels.contains(ON) || !labels.contains(OFF)) return -1;
        return labels.indexOf(on ? ON : OFF);
    }

    static boolean acknowledged(List<String> labels, boolean on, int pressed) {
        return labels.size() == 2 && (pressed == 0 || pressed == 1)
                && "Done".equals(labels.get(pressed))
                && (on ? OFF : ON).equals(labels.get(1 - pressed));
    }

    private PanelScenes() {}
}
