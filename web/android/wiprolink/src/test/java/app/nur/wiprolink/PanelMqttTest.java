package app.nur.wiprolink;

import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.Test;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

import static org.junit.Assert.*;

public class PanelMqttTest {
    private MqttMessage message(String text) {
        return new MqttMessage(text.getBytes(StandardCharsets.UTF_8));
    }

    private PanelCommand read(String topic, MqttMessage message) {
        return PanelMqtt.decode(new PanelCommand.Decoder(), topic, message, 10);
    }

    @Test public void acceptsOnlyExplicitLiveCommandsForThisPanel() {
        assertTrue(read(PanelMqtt.SET, message("ON")).on);
        assertFalse(read(PanelMqtt.SET, message("OFF")).on);
        for (String input : new String[]{"", "on", "OFF ", "ON\n", "TOGGLE", "1", "OFF\0"}) {
            assertNull(read(PanelMqtt.SET, message(input)));
        }
        assertNull(read(PanelMqtt.STATE, message("ON")));
        assertNull(read("nur/wipro/bulb/set", message("ON")));
        MqttMessage retained = message("ON");
        retained.setRetained(true);
        assertNull(read(PanelMqtt.SET, retained));
        MqttMessage duplicate = new MqttMessage("ON".getBytes(StandardCharsets.UTF_8)) {
            @Override public boolean isDuplicate() { return true; }
        };
        assertNull(read(PanelMqtt.SET, duplicate));
    }

    @Test public void rejectsInvalidAndNonLocalBrokers() {
        for (String invalid : new String[]{"host=example.org", "host=8.8.8.8", "host=0.0.0.0",
                "host=192.168.0.257", "host=192.168.1.10\nport=0", "host=10.0.2.4\nport=90000"}) {
            byte[] bytes = (invalid + "\nuser=panel\npassword=test\n").getBytes(StandardCharsets.US_ASCII);
            assertThrows(IOException.class, () -> new PanelMqtt(new ByteArrayInputStream(bytes), null));
        }
        assertThrows(IOException.class, () -> new PanelMqtt(new ByteArrayInputStream(new byte[0]), null));
    }

    @Test public void usesLongDozeKeepAliveAndCappedExponentialReconnectBackoff() {
        assertTrue("Keepalive should tolerate multi-minute Doze sleep", PanelMqtt.KEEP_ALIVE_SECONDS >= 300);
        assertEquals(2, PanelMqtt.nextBackoffSeconds(1));
        assertEquals(4, PanelMqtt.nextBackoffSeconds(2));
        assertEquals(8, PanelMqtt.nextBackoffSeconds(4));
        assertEquals(16, PanelMqtt.nextBackoffSeconds(8));
        assertEquals(32, PanelMqtt.nextBackoffSeconds(16));
        assertEquals(PanelMqtt.MAX_BACKOFF_SECONDS, PanelMqtt.nextBackoffSeconds(32));
        assertEquals(PanelMqtt.MAX_BACKOFF_SECONDS, PanelMqtt.nextBackoffSeconds(60));
    }
}
