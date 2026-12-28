package app.nur.wiprolink;

import org.junit.Test;

import static org.junit.Assert.*;

public class PanelCommandTest {
    private final PanelCommand.Decoder decoder = new PanelCommand.Decoder();

    @Test public void waitsForOnAndNeverCarriesSettingsAcrossOffOrAnotherSession() {
        assertNull(decoder.consume("B:41", 1));
        assertNull(decoder.consume("K:3900", 2));
        PanelCommand request = decoder.consume("ON", 3);
        assertTrue(request.adjustment());
        assertEquals(41, request.brightness);
        assertEquals(3900, request.kelvin);
        assertFalse(decoder.consume("ON", 5).adjustment());
        assertNull(decoder.consume("E:Reading", 10));
        assertFalse(decoder.consume("OFF", 12).on);
        assertFalse(decoder.consume("ON", 13).adjustment());
        assertNull(decoder.consume("B:30", 25));
        assertFalse(decoder.consume("ON", 1000).adjustment());
    }

    @Test public void permitsOnlyTheSupportedDialsAndNamedPresets() {
        for (String bad : new String[]{"B:0", "B:101", "K:2699", "K:6501", "E:Color",
                "E:Music", "E:Smart Bulb", "B:-2", "K:4000.0", "E:Reading\n"}) {
            assertNull(decoder.consume(bad, 0));
            assertFalse(decoder.consume("ON", 1).adjustment());
        }
        for (String mode : PanelCommand.MODES) {
            assertNull(decoder.consume("E:" + mode, 15));
            PanelCommand command = decoder.consume("ON", 17);
            assertEquals(mode, command.mode);
            assertEquals(!mode.equals("White"), command.scene());
        }
    }

    @Test public void dialRoundTripsAcrossItsFullSweep() {
        for (int k = PanelCommand.WARM; k <= PanelCommand.COOL; k += 5) {
            double angle = PanelDial.angle(k);
            assertEquals(k, PanelDial.kelvin(338 * Math.sin(angle), -338 * Math.cos(angle)));
        }
        assertEquals(0, PanelDial.kelvin(0, 338));
        assertEquals(0, PanelDial.kelvin(0, 0));
        assertThrows(IllegalArgumentException.class, () -> PanelDial.angle(6600));
        assertEquals(.005f, PanelDial.position(1), .001);
        assertEquals(.495f, PanelDial.position(50), .001);
        assertEquals(.995f, PanelDial.position(100), .001);
    }
}
