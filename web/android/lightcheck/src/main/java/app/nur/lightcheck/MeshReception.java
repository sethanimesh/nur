package app.nur.lightcheck;

/**
 * Count Mesh Proxy Data Out notifications. Confirm the framing of a Secure Network beacon
 * without storing, authenticating or decoding its contents. A small MTU can split a beacon.
 */
final class MeshReception {
    private static final int BEACON_LENGTH = 22;
    private static final int BEACON_PDU = 1;
    private static final int SECURE_NETWORK = 1;

    private int pending;
    int notifications;
    boolean beacon;

    void accept(int header, int firstByte, int payloadSize) {
        if (payloadSize < 1 || payloadSize > 65) {
            pending = 0;
            return;
        }
        notifications++;
        if ((header & 0x3f) != BEACON_PDU) {
            pending = 0;
            return;
        }
        switch ((header >> 6) & 3) {
            case 0: // Complete
                pending = 0;
                beacon |= firstByte == SECURE_NETWORK && payloadSize == BEACON_LENGTH;
                break;
            case 1: // First
                pending = firstByte == SECURE_NETWORK && payloadSize < BEACON_LENGTH ? payloadSize : 0;
                break;
            case 2: // Continuation
                pending = pending > 0 && pending + payloadSize < BEACON_LENGTH ? pending + payloadSize : 0;
                break;
            case 3: // Last
                beacon |= pending > 0 && pending + payloadSize == BEACON_LENGTH;
                pending = 0;
                break;
        }
    }
}
