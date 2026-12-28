package app.nur.wiprolink;

import org.junit.Test;
import java.util.List;
import static org.junit.Assert.*;

public class PanelScenesTest {
    @Test public void mapsByNameInEitherOrder() {
        List<String> labels = List.of("Panel Off", "Panel On");
        assertEquals(1, PanelScenes.index(labels, true));
        assertEquals(0, PanelScenes.index(labels, false));
        assertEquals(0, PanelScenes.index(List.of("Panel On", "Panel Off"), true));
        assertEquals(1, PanelScenes.index(List.of("Panel On", "Panel Off"), false));
    }

    @Test public void rejectsIncompleteUnexpectedAndAmbiguousWidgets() {
        for (List<String> labels : List.of(List.<String>of(), List.of("Panel On"),
                List.of("Panel On", "Panel On"), List.of("Smart Bulb", "Panel Off"),
                List.of("Panel On", "Panel Off", "Other"), List.of("Done", "Panel Off"),
                List.of("panel on", "Panel Off"), List.of("Panel On ", "Panel Off"))) {
            assertEquals(-1, PanelScenes.index(labels, true));
            assertEquals(-1, PanelScenes.index(labels, false));
        }
    }

    @Test public void onlyAcceptsDoneInThePressedCellWithAnUnchangedPeer() {
        assertTrue(PanelScenes.acknowledged(List.of("Done", "Panel Off"), true, 0));
        assertTrue(PanelScenes.acknowledged(List.of("Panel On", "Done"), false, 1));
        assertFalse(PanelScenes.acknowledged(List.of("Done", "Panel Off"), false, 0));
        assertFalse(PanelScenes.acknowledged(List.of("Failed", "Panel Off"), true, 0));
        assertFalse(PanelScenes.acknowledged(List.of("Done", "Done"), true, 0));
        assertFalse(PanelScenes.acknowledged(List.of("Panel Off", "Done"), true, 0));
        assertFalse(PanelScenes.acknowledged(List.of("Done"), true, 0));
        assertFalse(PanelScenes.acknowledged(List.of("Done", "Panel Off"), true, -1));
    }
}
