package app.nur.lightcheck;

import static org.junit.Assert.*;

import java.util.Arrays;
import org.junit.Test;

public class AdvertisementTest {
    private static final byte[] BEACON = {
        23, 0x2b, 1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
    };
    private static final byte[] PROXY = {0, 1, 2, 3, 4, 5, 6, 7, 8};

    @Test public void acceptsAppAndSystemAddressFormats() {
        assertEquals("12:34:56:78:90:AB", Advertisement.address("1234567890ab"));
        assertEquals("12:34:56:78:90:AB", Advertisement.address("12-34-56-78-90-ab"));
        assertEquals("12:34:56:78:90:AB", Advertisement.address("12:34:56:78:90:AB"));
        assertEquals("", Advertisement.address("1234567890axy"));
        assertEquals("", Advertisement.address(""));
    }

    @Test public void secureBeaconAloneDoesNotImplyConnection() {
        Advertisement ad = new Advertisement();
        ad.add(false, -57, BEACON);
        ad.add(false, -69, BEACON);
        assertEquals(2, ad.count);
        assertEquals(0, ad.offers);
        assertEquals(-69, ad.min);
        assertEquals(-57, ad.max);
        assertTrue(ad.features.contains("Secure mesh beacon"));
        assertTrue(ad.hasNetworkId());
        assertFalse(ad.hasMatchingProxy());
    }

    @Test public void serviceDataRequiresMatchingNetworkAndType() {
        Advertisement ad = new Advertisement();
        ad.observeProxy(PROXY);
        assertFalse(ad.hasMatchingProxy());
        ad.add(false, -58, BEACON);
        ad.observeProxy(null);
        ad.observeProxy(Arrays.copyOf(PROXY, 8));
        ad.observeProxy(new byte[]{1,1,2,3,4,5,6,7,8});
        ad.observeProxy(new byte[]{0,1,2,3,4,5,6,7,9});
        assertFalse(ad.hasMatchingProxy());
        ad.observeProxy(PROXY);
        assertTrue(ad.hasMatchingProxy());
        assertEquals(0, ad.offers);
    }

    @Test public void connectableServiceListAndDataAreLittleEndian() {
        Advertisement ad = new Advertisement();
        ad.add(true, -65, new byte[]{2,1,6,5,3,0x27,0x18,0x28,0x18,4,0x16,0x28,0x18,0,0});
        assertEquals(1, ad.offers);
        assertTrue(ad.features.contains("Mesh setup · 1827"));
        assertTrue(ad.features.contains("Mesh proxy · 1828"));
        assertFalse(ad.hasMatchingProxy());
    }

    @Test public void truncatedRecordsAreIgnored() {
        Advertisement ad = new Advertisement();
        ad.add(false, -60, null);
        for (int i = 0; i < BEACON.length; i++) ad.add(false, -60, Arrays.copyOf(BEACON, i));
        ad.add(false, -60, new byte[]{(byte) 255, 0x2b, 1});
        ad.add(false, -60, new byte[]{1, 0x2b, 1, 0x16, 2, 0x03, 0x27});
        assertFalse(ad.hasNetworkId());
        assertFalse(ad.hasMatchingProxy());
    }
}
