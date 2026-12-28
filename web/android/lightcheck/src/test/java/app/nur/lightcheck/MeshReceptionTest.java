package app.nur.lightcheck;

import static org.junit.Assert.*;
import org.junit.Test;

public class MeshReceptionTest {
    @Test public void completeSecureNetworkBeacon() {
        MeshReception rx = new MeshReception();
        rx.accept(1, 1, 22);
        assertTrue(rx.beacon);
        assertEquals(1, rx.notifications);
    }

    @Test public void segmentedBeaconAtDefaultAttMtu() {
        MeshReception rx = new MeshReception();
        rx.accept(0x41, 1, 19);
        assertFalse(rx.beacon);
        rx.accept(0xc1, 0, 3);
        assertTrue(rx.beacon);
        assertEquals(2, rx.notifications);
    }

    @Test public void missingOrWrongFragmentsDoNotVerify() {
        MeshReception rx = new MeshReception();
        rx.accept(0xc1, 1, 22);
        rx.accept(0x41, 1, 19);
        rx.accept(0x80, 1, 1);
        rx.accept(0xc1, 1, 3);
        rx.accept(0x41, 1, 19);
        rx.accept(0xc1, 1, 2);
        rx.accept(1, 2, 22);
        rx.accept(1, 1, 0);
        rx.accept(0, 1, 22);
        assertFalse(rx.beacon);
    }
}
