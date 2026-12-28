package app.nur.wiprolink;

import org.eclipse.paho.client.mqttv3.IMqttDeliveryToken;
import org.eclipse.paho.client.mqttv3.MqttCallback;
import org.eclipse.paho.client.mqttv3.MqttClient;
import org.eclipse.paho.client.mqttv3.MqttConnectOptions;
import org.eclipse.paho.client.mqttv3.MqttException;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.Properties;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/** One clean MQTT session. A disconnected link must never replay a power command. */
final class PanelMqtt {
    static final String BASE = "nur/wipro/smart_panel_10w/";
    static final String SET = BASE + "set";
    static final String STATE = BASE + "state";
    static final String STATUS = BASE + "availability";
    static final String CONFIG = "panel.properties";
    // Keepalive sized for Doze/PSM sleep without periodic QoS 1 heartbeats waking Wi-Fi.
    // Availability uses retained online/offline + broker LWT on ungraceful disconnect.
    static final int KEEP_ALIVE_SECONDS = 300;
    static final int MAX_BACKOFF_SECONDS = 60;

    interface Listener {
        void connected(boolean connected);
        void command(PanelCommand command, long session);
    }

    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final Listener listener;
    private final String address;
    private final String user;
    private final char[] password;
    private volatile boolean closing;
    private volatile boolean ready;
    private volatile long session;
    private MqttClient client;
    private ScheduledFuture<?> retry;
    private boolean announced;
    private boolean announcedValue;
    private int backoff = 1;

    PanelMqtt(InputStream source, Listener listener) throws IOException {
        Properties config = new Properties();
        config.load(source);
        String host = config.getProperty("host", "");
        String port = config.getProperty("port", "1883");
        user = config.getProperty("user", "");
        password = config.getProperty("password", "").toCharArray();
        if (!host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}") || user.isEmpty() || password.length == 0
                || !port.matches("[0-9]{1,5}") || Integer.parseInt(port) > 65535
                || Integer.parseInt(port) < 1) throw new IOException("Invalid broker configuration");
        InetAddress ip = InetAddress.getByName(host);
        if (!ip.isSiteLocalAddress() && !ip.isLoopbackAddress()) {
            throw new IOException("Use a local broker");
        }
        address = "tcp://" + ip.getHostAddress() + ":" + port;
        this.listener = listener;
    }

    void start() {
        worker.execute(this::connect);
    }

    /** Wi-Fi returned or Android resumed networking. Only touch the live link on its worker. */
    void recover() {
        if (closing) return;
        worker.execute(() -> {
            if (closing) return;
            if (retry != null) {
                // Supersede the timer. A second connection with the same ID would evict us.
                retry.cancel(false);
                backoff = 1;
                connect();
            } else if (client != null && client.isConnected()) {
                // A suspended TCP socket can look connected for an entire keepalive period.
                // Require a broker acknowledgement, without replaying a state or command.
                publishAvailability(true);
            }
        });
    }

    void ready(boolean value) {
        if (closing || value == ready) return;
        ready = value;
        worker.execute(() -> publishAvailability(false));
    }

    boolean current(long id) {
        return !closing && ready && session == id;
    }

    boolean listenerIs(Listener candidate) {
        return listener == candidate;
    }

    void report(String state) {
        if (closing) return;
        long id = session;
        worker.execute(() -> {
            if (current(id)) publish(STATE, state, true);
        });
    }

    static PanelCommand decode(PanelCommand.Decoder decoder, String topic,
                               MqttMessage message, long now) {
        if (!SET.equals(topic) || message.isRetained() || message.isDuplicate()
                || message.getPayload().length > 32) return decoder.consume(null, now);
        return decoder.consume(new String(message.getPayload(), StandardCharsets.US_ASCII), now);
    }

    static int nextBackoffSeconds(int currentSeconds) {
        return Math.min(MAX_BACKOFF_SECONDS, Math.max(1, currentSeconds * 2));
    }

    private void connect() {
        retry = null;
        if (closing || client != null) return;
        long id = ++session;
        try {
            client = new MqttClient(address, "nur-wipro-panel-10w", new MemoryPersistence());
            client.setTimeToWait(6000);
            client.setCallback(new MqttCallback() {
                final PanelCommand.Decoder decoder = new PanelCommand.Decoder();
                @Override public void connectionLost(Throwable cause) {
                    if (!closing) worker.execute(() -> disconnected(id));
                }
                @Override public void deliveryComplete(IMqttDeliveryToken token) {}
                @Override public void messageArrived(String topic, MqttMessage message) {
                    if (!current(id)) return;
                    PanelCommand command = decode(decoder, topic, message,
                            TimeUnit.NANOSECONDS.toMillis(System.nanoTime()));
                    if (command != null) listener.command(command, id);
                }
            });
            MqttConnectOptions options = new MqttConnectOptions();
            options.setMqttVersion(MqttConnectOptions.MQTT_VERSION_3_1_1);
            options.setCleanSession(true);
            options.setUserName(user);
            options.setPassword(password);
            options.setKeepAliveInterval(KEEP_ALIVE_SECONDS);
            options.setConnectionTimeout(5);
            options.setWill(STATUS, bytes("offline"), 1, true);
            client.connect(options);
            client.subscribe(SET, 0);
            backoff = 1;
            announced = false;
            if (!closing) {
                listener.connected(true);
                publishAvailability(true);
            }
        } catch (MqttException | RuntimeException failed) {
            disconnected(id);
        }
    }

    private void publishAvailability(boolean force) {
        if (closing || client == null || !client.isConnected()) return;
        boolean available = ready;
        if (force || !announced || available != announcedValue) {
            // Retain both online and offline so HA stays synced without periodic heartbeats.
            publish(STATUS, available ? "online" : "offline", true);
            announced = true;
            announcedValue = available;
        }
    }

    private void publish(String topic, String value, boolean retain) {
        if (client == null || !client.isConnected()) return;
        try {
            client.publish(topic, bytes(value), 1, retain);
        } catch (MqttException failure) {
            disconnected(session);
        }
    }

    private static byte[] bytes(String value) {
        return value.getBytes(StandardCharsets.US_ASCII);
    }

    private void disconnected(long id) {
        if (closing || session != id) return;
        session++;
        listener.connected(false);
        dispose(false);
        retry = worker.schedule(this::connect, backoff, TimeUnit.SECONDS);
        backoff = nextBackoffSeconds(backoff);
    }

    private void dispose(boolean graceful) {
        if (client == null) return;
        try {
            if (graceful && client.isConnected()) {
                client.publish(STATUS, bytes("offline"), 1, true);
                client.disconnect(1000);
            }
        } catch (MqttException ignored) {
            // The broker sends the offline will if a graceful shutdown is impossible.
        }
        try {
            client.disconnectForcibly(0, 500, false);
        } catch (MqttException ignored) {}
        try {
            client.close(true);
        } catch (MqttException ignored) {}
        client = null;
    }

    void stop() {
        if (closing) return;
        closing = true;
        worker.execute(() -> {
            dispose(true);
            worker.shutdownNow();
        });
    }
}
