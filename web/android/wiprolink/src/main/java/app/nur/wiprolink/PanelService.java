package app.nur.wiprolink;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.TimeZone;

/** Holds the approved widget even when Nur is the foreground launcher. */
public final class PanelService extends Service {
    static final String PREFS = "link";
    static final String ENABLED = "enabled";
    static final String NIGHT_SLEEP = "night_sleep";
    static final boolean DEFAULT_NIGHT_SLEEP = false;
    static final String QUIET_START = "quiet_start_minutes";
    static final String QUIET_END = "quiet_end_minutes";
    static final String EXTRA_FORCE_WAKE = "force_wake";
    private static final String CHANNEL = "ceiling_link";
    private static final int NOTICE = 842;
    private static final int SCHEDULE_REQUEST_CODE = 843;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final LocalBinder binder = new LocalBinder();
    private PanelWidget panel;
    private PanelMqtt link;
    private SharedPreferences prefs;
    private PowerManager.WakeLock actionLock;
    private ConnectivityManager networks;
    private boolean connected;
    private int lastNotice;
    private boolean destroyed;
    private boolean waiting;
    private Pending next;

    private final ConnectivityManager.NetworkCallback networkCallback =
            new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network network) { recoverLink(); }
    };

    private final BroadcastReceiver deviceReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED.equals(intent.getAction())) {
                if (!getSystemService(PowerManager.class).isDeviceIdleMode()) recoverLink();
            } else if (BluetoothAdapter.ACTION_STATE_CHANGED.equals(intent.getAction())) {
                if (bluetooth()) recoverLink();
                else update();
            }
        }
    };

    private void recoverLink() {
        // A connectivity event must never restart a paused or sleeping installation.
        if (destroyed || link == null) return;
        if (!waiting && !panel.busy() && !panel.ready()) refreshBinding();
        else update();
        link.recover();
    }

    private static final class Pending {
        final PanelCommand command;
        final long session;
        final long created = SystemClock.elapsedRealtime();

        Pending(PanelCommand command, long session) {
            this.command = command;
            this.session = session;
        }
    }

    final class LocalBinder extends Binder {
        PanelService getService() { return PanelService.this; }
    }

    static boolean isNightSleepActive(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!p.getBoolean(NIGHT_SLEEP, DEFAULT_NIGHT_SLEEP)) return false;
        int start = p.getInt(QUIET_START, QuietSchedule.DEFAULT_START_MINUTES);
        int end = p.getInt(QUIET_END, QuietSchedule.DEFAULT_END_MINUTES);
        return QuietSchedule.isInQuietHours(System.currentTimeMillis(), TimeZone.getDefault(), start, end);
    }

    static void syncSchedule(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences p = app.getSharedPreferences(PREFS, MODE_PRIVATE);
        boolean enabled = p.getBoolean(ENABLED, false);
        boolean nightSleep = p.getBoolean(NIGHT_SLEEP, DEFAULT_NIGHT_SLEEP);
        if (!enabled) {
            cancelBoundaryAlarm(app);
            app.stopService(new Intent(app, PanelService.class));
            return;
        }
        if (nightSleep) {
            int start = p.getInt(QUIET_START, QuietSchedule.DEFAULT_START_MINUTES);
            int end = p.getInt(QUIET_END, QuietSchedule.DEFAULT_END_MINUTES);
            scheduleNextBoundaryAlarm(app, start, end);
            if (QuietSchedule.isInQuietHours(System.currentTimeMillis(), TimeZone.getDefault(), start, end)) {
                app.stopService(new Intent(app, PanelService.class));
                return;
            }
        } else {
            cancelBoundaryAlarm(app);
        }
        try {
            app.startForegroundService(new Intent(app, PanelService.class));
        } catch (IllegalStateException | SecurityException ignored) {
            // Android 12+ background FGS restriction; reconnects when opened or resumed.
        }
    }

    private static PendingIntent boundaryPendingIntent(Context context) {
        Intent intent = new Intent(context, LinkScheduleReceiver.class);
        intent.setAction(LinkScheduleReceiver.ACTION_BOUNDARY);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(context, SCHEDULE_REQUEST_CODE, intent, flags);
    }

    private static void scheduleNextBoundaryAlarm(Context context, int startMinutes, int endMinutes) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        long nextMs = QuietSchedule.nextBoundaryEpochMs(
                System.currentTimeMillis(), TimeZone.getDefault(), startMinutes, endMinutes);
        if (nextMs <= 0L) {
            cancelBoundaryAlarm(context);
            return;
        }
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextMs, boundaryPendingIntent(context));
    }

    private static void cancelBoundaryAlarm(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(boundaryPendingIntent(context));
    }

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        actionLock = getSystemService(PowerManager.class).newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK, "nur:panel_command");
        actionLock.setReferenceCounted(false);
        panel = new PanelWidget(this, this::update);
        panel.start();
        IntentFilter filter = new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED);
        filter.addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(deviceReceiver, filter, RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(deviceReceiver, filter);
        }
        networks = getSystemService(ConnectivityManager.class);
        if (networks != null) networks.registerDefaultNetworkCallback(networkCallback, main);
    }

    @Override public IBinder onBind(Intent intent) { return binder; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager notices = getSystemService(NotificationManager.class);
        notices.createNotificationChannel(new NotificationChannel(CHANNEL,
                getString(R.string.notification_channel), NotificationManager.IMPORTANCE_LOW));
        startForeground(NOTICE, notification(R.string.connecting));

        boolean forceWake = intent != null && intent.getBooleanExtra(EXTRA_FORCE_WAKE, false);
        if (prefs.getBoolean(NIGHT_SLEEP, DEFAULT_NIGHT_SLEEP)) {
            scheduleNextBoundaryAlarm(
                    this,
                    prefs.getInt(QUIET_START, QuietSchedule.DEFAULT_START_MINUTES),
                    prefs.getInt(QUIET_END, QuietSchedule.DEFAULT_END_MINUTES));
            if (!forceWake && isNightSleepActive(this)) {
                shutdown();
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }
        } else {
            cancelBoundaryAlarm(this);
        }

        if (link == null) connect();
        return link != null ? START_STICKY : START_NOT_STICKY;
    }

    private void connect() {
        try (InputStream source = openFileInput(PanelMqtt.CONFIG)) {
            link = new PanelMqtt(source, new PanelMqtt.Listener() {
                @Override public void connected(boolean online) {
                    main.post(() -> {
                        if (link != null && !destroyed && link.listenerIs(this)) {
                            connected = online;
                            if (!online) {
                                next = null;
                                PanelAccess.cancel();
                            }
                            update();
                        }
                    });
                }

                @Override public void command(PanelCommand command, long session) {
                    long arrival = SystemClock.elapsedRealtime();
                    main.post(() -> {
                        if (!destroyed && link != null && link.listenerIs(this) && link.current(session)
                                && SystemClock.elapsedRealtime() - arrival < 1500) {
                            begin(command, session);
                        }
                    });
                }
            });
            prefs.edit().putBoolean(ENABLED, true).apply();
            if (prefs.getBoolean(NIGHT_SLEEP, DEFAULT_NIGHT_SLEEP)) {
                scheduleNextBoundaryAlarm(
                        this,
                        prefs.getInt(QUIET_START, QuietSchedule.DEFAULT_START_MINUTES),
                        prefs.getInt(QUIET_END, QuietSchedule.DEFAULT_END_MINUTES));
            }
            link.ready(available());
            link.start();
            update();
        } catch (IOException | IllegalArgumentException e) {
            pause();
        }
    }

    void pause() {
        prefs.edit().putBoolean(ENABLED, false).apply();
        cancelBoundaryAlarm(this);
        shutdown();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    boolean nightSleepEnabled() {
        return prefs.getBoolean(NIGHT_SLEEP, DEFAULT_NIGHT_SLEEP);
    }

    boolean sleepingForNight() {
        return link == null && prefs.getBoolean(ENABLED, false) && isNightSleepActive(this);
    }

    void setNightSleep(boolean enabled) {
        prefs.edit().putBoolean(NIGHT_SLEEP, enabled).apply();
        if (prefs.getBoolean(ENABLED, false)) {
            syncSchedule(this);
        } else if (!enabled) {
            cancelBoundaryAlarm(this);
        }
    }

    private void shutdown() {
        if (link != null) link.stop();
        link = null;
        next = null;
        PanelAccess.cancel();
        releaseActionLock();
        connected = false;
        lastNotice = 0;
    }

    @Override public void onDestroy() {
        destroyed = true;
        shutdown();
        unregisterReceiver(deviceReceiver);
        if (networks != null) networks.unregisterNetworkCallback(networkCallback);
        main.removeCallbacksAndMessages(null);
        panel.stop();
        super.onDestroy();
    }

    private boolean bluetooth() {
        if (Build.VERSION.SDK_INT >= 31
                && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
                != PackageManager.PERMISSION_GRANTED) return false;
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        return adapter != null && adapter.isEnabled();
    }

    boolean configured() { return getFileStreamPath(PanelMqtt.CONFIG).isFile(); }
    boolean enabled() { return link != null; }
    boolean bound() { return panel.bound(); }
    boolean available() { return !waiting && bluetooth() && panel.ready(); }

    void refreshBinding() {
        if (!panel.bound()) panel.start();
        else if (!waiting) panel.recheck();
        update();
    }

    void resumeFromUi() {
        refreshBinding();
        if (link != null) {
            link.recover();
        } else if (prefs.getBoolean(ENABLED, false) && configured() && bluetooth()
                && !isNightSleepActive(this)) {
            // Android may have denied a scheduled foreground start while the UI was hidden.
            syncSchedule(this);
        }
    }

    /** On-demand widget inspection while WidgetActivity is actively visible on screen. */
    void probeWidgetForUi() {
        if (panel.bound() && !panel.busy()) {
            panel.probeReadyNow();
        }
    }

    private void update() {
        if (link == null || destroyed) return;
        if (!panel.busy() && !waiting) link.ready(available());
        int state = status();
        if (state == R.string.sending || state == lastNotice) return;
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            getSystemService(NotificationManager.class).notify(NOTICE, notification(state));
        }
        lastNotice = state;
    }

    int status() {
        if (!bound()) return R.string.setup;
        if (!bluetooth()) return R.string.no_bluetooth;
        if (panel.busy() || waiting) return R.string.sending;
        if (!panel.ready()) return R.string.loading;
        if (sleepingForNight()) return R.string.sleeping;
        if (link == null) return R.string.ready;
        return connected ? R.string.online : R.string.connecting;
    }

    int last() {
        String value = prefs.getString("last", "");
        return switch (value) {
            case "ON" -> R.string.last_on;
            case "OFF" -> R.string.last_off;
            case "FAILED" -> R.string.failed;
            case "ADJUSTED" -> R.string.adjusted;
            case "UNAVAILABLE" -> R.string.access_needed;
            case "SCREEN" -> R.string.screen_needed;
            default -> 0;
        };
    }

    void runScene(boolean on) {
        begin(PanelCommand.power(on), 0);
    }

    private void begin(PanelCommand request, long session) {
        if (destroyed || !bluetooth()) return;
        if (waiting || panel.busy()) {
            // A rapid drag can finish during the previous adjustment. Keep only
            // the latest request for this live connection, never across a reconnect.
            next = new Pending(request, session);
            if (!request.on) PanelAccess.cancel();
            return;
        }
        if (request.adjustment() && !PanelAccess.canAdjust()) {
            // Do not power on a dark room when we cannot apply the requested dim level.
            prefs.edit().putString("last", PanelAccess.enabled() ? "SCREEN" : "UNAVAILABLE").apply();
            return;
        }
        waiting = true;
        // Protect only the short widget/gesture transaction. The screen stays
        // asleep for power commands and idle connections hold no wake lock.
        actionLock.acquire(12_000);
        boolean powered = prefs.getBoolean("powered", "ON".equals(prefs.getString("last", "")));
        if (request.adjustment() && powered) {
            adjust(request, link, session);
        } else {
            panel.refreshScenes();
            runWhenReady(request, SystemClock.elapsedRealtime() + 1400, link, session);
        }
    }

    private boolean valid(PanelMqtt origin, long session) {
        return !destroyed && link == origin && bluetooth()
                && (session == 0 || (origin != null && origin.current(session)));
    }

    private void runWhenReady(PanelCommand request, long deadline, PanelMqtt origin, long session) {
        if (!valid(origin, session)) { finish(); return; }
        if (SystemClock.elapsedRealtime() >= deadline) {
            prefs.edit().putString("last", "FAILED").apply();
            finish();
            return;
        }
        // Wipro briefly replaces the scene label after a tap.
        if (!panel.probeReadyNow()) {
            main.postDelayed(() -> runWhenReady(request, deadline, origin, session), 50);
            return;
        }
        panel.execute(request.on, done -> {
            if (!done) {
                prefs.edit().putString("last", "FAILED").apply();
                finish();
                return;
            }
            prefs.edit().putString("last", request.on ? "ON" : "OFF")
                    .putBoolean("powered", request.on).apply();
            if (valid(origin, session)) {
                report(origin);
                if (request.adjustment() && next == null) {
                    adjust(request, origin, session);
                    return;
                }
            }
            finish();
        });
    }

    private void adjust(PanelCommand request, PanelMqtt origin, long session) {
        PanelAccess.adjust(request, reading -> {
            if (reading == null) {
                prefs.edit().putString("last", "FAILED").apply();
            } else {
                SharedPreferences.Editor change = prefs.edit()
                        .putString("last", "ADJUSTED").putString("effect", reading.mode);
                if (reading.brightness != 0) change.putInt("brightness", reading.brightness);
                if (reading.kelvin != 0) change.putInt("kelvin", reading.kelvin);
                change.apply();
                if (valid(origin, session)) report(origin);
            }
            finish();
        });
    }

    private void report(PanelMqtt origin) {
        if (origin == null) return;
        try {
            JSONObject state = new JSONObject();
            state.put("state", prefs.getBoolean("powered", false) ? "ON" : "OFF");
            if (prefs.contains("brightness")) state.put("brightness", prefs.getInt("brightness", 0));
            if (prefs.contains("kelvin")) state.put("kelvin", prefs.getInt("kelvin", 0));
            if (prefs.contains("effect")) state.put("effect", prefs.getString("effect", null));
            origin.report(state.toString());
        } catch (JSONException invalid) {
            prefs.edit().putString("last", "FAILED").apply();
        }
    }

    private void finish() {
        waiting = false;
        releaseActionLock();
        Pending pending = next;
        next = null;
        if (pending != null && SystemClock.elapsedRealtime() - pending.created
                < (pending.command.on ? 1800 : 5000)
                && valid(link, pending.session)) {
            begin(pending.command, pending.session);
        }
        if (!destroyed) main.postDelayed(() -> {
            // A failed refresh must not strand the link offline after the scene labels return.
            if (!waiting && !panel.ready()) panel.recheck();
            update();
        }, 1500);
    }

    private void releaseActionLock() {
        if (actionLock.isHeld()) actionLock.release();
    }

    private Notification notification(int message) {
        PendingIntent control = PendingIntent.getActivity(this, 0,
                new Intent(this, WidgetActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_panel)
                .setContentTitle(getString(R.string.title))
                .setContentText(getString(message))
                .setContentIntent(control).setOngoing(true).setOnlyAlertOnce(true)
                .setShowWhen(false).setCategory(Notification.CATEGORY_SERVICE).build();
    }
}
