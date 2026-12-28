package app.nur.wiprolink;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.*;

/** Exercise the real Paho client on loopback. No household credentials or actual lamp. */
public class PanelMqttConnectionTest implements PanelMqtt.Listener {
    private final BlockingQueue<Boolean> connections = new LinkedBlockingQueue<>();
    private final BlockingQueue<Long> commands = new LinkedBlockingQueue<>();

    @Override public void connected(boolean connected) { connections.add(connected); }
    @Override public void command(PanelCommand command, long session) { commands.add(session); }

    private PanelMqtt start(ServerSocket broker) throws IOException {
        String properties = "host=127.0.0.1\nport=" + broker.getLocalPort() + "\nuser=test\npassword=test\n";
        PanelMqtt link = new PanelMqtt(
                new ByteArrayInputStream(properties.getBytes(StandardCharsets.US_ASCII)), this);
        link.ready(true);
        link.start();
        return link;
    }

    // These messages use the one-byte remaining length in MQTT 3.1.1.
    private static DataInputStream packet(Socket socket, int expected) throws IOException {
        DataInputStream input = new DataInputStream(socket.getInputStream());
        assertEquals(expected, input.readUnsignedByte());
        int size = input.readUnsignedByte();
        assertTrue(size < 128);
        byte[] data = new byte[size];
        input.readFully(data);
        return new DataInputStream(new ByteArrayInputStream(data));
    }

    private static void send(Socket socket, int... bytes) throws IOException {
        for (int b : bytes) socket.getOutputStream().write(b);
    }

    private static void availability(Socket socket, String expected) throws IOException {
        DataInputStream status = packet(socket, 0x33); // retained QoS 1 PUBLISH
        assertEquals(PanelMqtt.STATUS, status.readUTF());
        int id = status.readUnsignedShort();
        assertEquals(expected, new String(status.readAllBytes(), StandardCharsets.US_ASCII));
        send(socket, 0x40, 2, id >> 8, id); // PUBACK
    }

    private void handshake(Socket socket) throws Exception {
        socket.setSoTimeout(4000);
        DataInputStream connect = packet(socket, 0x10);
        assertEquals("MQTT", connect.readUTF());
        assertEquals(4, connect.readUnsignedByte());
        assertEquals(0xEE, connect.readUnsignedByte()); // clean session, retained QoS 1 will
        assertEquals(PanelMqtt.KEEP_ALIVE_SECONDS, connect.readUnsignedShort());
        assertEquals("nur-wipro-panel-10w", connect.readUTF());
        assertEquals(PanelMqtt.STATUS, connect.readUTF());
        assertEquals("offline", connect.readUTF());
        send(socket, 0x20, 2, 0, 0);
        DataInputStream sub = packet(socket, 0x82);
        int id = sub.readUnsignedShort();
        assertEquals(PanelMqtt.SET, sub.readUTF());
        assertEquals(0, sub.readUnsignedByte());
        send(socket, 0x90, 3, id >> 8, id, 0);
        assertEquals(true, connections.poll(4, TimeUnit.SECONDS));
        availability(socket, "online");
    }

    private void liveCommand(Socket socket) throws IOException {
        DataOutputStream out = new DataOutputStream(socket.getOutputStream());
        out.writeByte(0x30);
        out.writeByte(2 + PanelMqtt.SET.length() + 3);
        out.writeUTF(PanelMqtt.SET);
        out.writeBytes("OFF");
    }

    @Test(timeout = 15000) public void wakeProbesOnlyAvailabilityAndCannotResumeAPausedLink()
            throws Exception {
        try (ServerSocket broker = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            broker.setSoTimeout(4000);
            PanelMqtt link = start(broker);
            try (Socket socket = broker.accept()) {
                handshake(socket);
                link.recover();
                availability(socket, "online");
                link.ready(false);
                availability(socket, "offline");
                link.recover();
                availability(socket, "offline");
                link.ready(true);
                availability(socket, "online");
                assertTrue(connections.isEmpty());
                assertTrue(commands.isEmpty());
                link.stop();
                link.recover();
                availability(socket, "offline");
                packet(socket, 0xE0); // DISCONNECT
            } finally { link.stop(); }
        }
    }

    @Test(timeout = 20000) public void networkReturnCancelsOldTimerAndRetiresLostSession()
            throws Exception {
        try (ServerSocket broker = new ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))) {
            broker.setSoTimeout(4000);
            PanelMqtt link = start(broker);
            try {
                long old;
                try (Socket first = broker.accept()) {
                    handshake(first);
                    liveCommand(first);
                    old = commands.poll(4, TimeUnit.SECONDS);
                    assertTrue(link.current(old));
                }
                assertEquals(false, connections.poll(4, TimeUnit.SECONDS));
                assertFalse(link.current(old));
                link.recover();
                try (Socket second = broker.accept()) {
                    handshake(second);
                    // Let the original one-second backoff expire. It must not evict us.
                    broker.setSoTimeout(1300);
                    assertThrows(java.net.SocketTimeoutException.class, broker::accept);
                    assertTrue(connections.isEmpty());
                    assertTrue(commands.isEmpty());
                    liveCommand(second);
                    long fresh = commands.poll(4, TimeUnit.SECONDS);
                    assertTrue(link.current(fresh));
                    assertFalse(link.current(old));
                    assertTrue(commands.isEmpty());
                    link.stop();
                    availability(second, "offline");
                }
            } finally { link.stop(); }
        }
    }

    @Test(timeout = 25000) public void sleepingSocketThatStopsAcknowledgingIsReplaced()
            throws Exception {
        try (ServerSocket broker = new ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))) {
            broker.setSoTimeout(4000);
            PanelMqtt link = start(broker);
            try (Socket stale = broker.accept()) {
                handshake(stale);
                link.recover();
                assertEquals(PanelMqtt.STATUS, packet(stale, 0x33).readUTF());
                // Leave TCP open, but withhold PUBACK as on a vanished route.
                assertEquals(false, connections.poll(10, TimeUnit.SECONDS));
                try (Socket fresh = broker.accept()) {
                    handshake(fresh);
                    assertTrue(commands.isEmpty());
                    link.stop();
                    availability(fresh, "offline");
                }
            } finally { link.stop(); }
        }
    }
}
