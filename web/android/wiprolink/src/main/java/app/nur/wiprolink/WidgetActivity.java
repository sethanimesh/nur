package app.nur.wiprolink;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.View;
import android.widget.TextView;

public final class WidgetActivity extends Activity {
    private static final int BIND = 1;
    private static final int CONFIGURE = 2;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private AppWidgetManager manager;
    private AppWidgetHost host;
    private PanelService service;
    private TextView link;
    private TextView nightSleep;
    private int pending;
    private TextView status;
    private boolean started;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.link);
        status = findViewById(R.id.status);
        manager = AppWidgetManager.getInstance(this);
        host = new AppWidgetHost(this, PanelWidget.HOST);
        pending = state == null ? 0 : state.getInt("pending");
        link = findViewById(R.id.link);
        nightSleep = findViewById(R.id.night_sleep);
        findViewById(R.id.scenes).setOnClickListener(v -> bindWidget());
        findViewById(R.id.on).setOnClickListener(v -> run(true));
        findViewById(R.id.off).setOnClickListener(v -> run(false));
        link.setOnClickListener(v -> {
            if (service == null) return;
            if (service.enabled()) service.pause();
            else startLink(true);
            refresh();
        });
        nightSleep.setOnClickListener(v -> {
            if (service == null) return;
            service.setNightSleep(!service.nightSleepEnabled());
            refresh();
        });
    }

    private void startLink(boolean forceWake) {
        if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.BLUETOOTH_CONNECT }, 3);
            return;
        }
        Intent intent = new Intent(this, PanelService.class);
        if (forceWake) intent.putExtra(PanelService.EXTRA_FORCE_WAKE, true);
        startForegroundService(intent);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == 3 && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            startLink(true);
        }
    }

    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((PanelService.LocalBinder) binder).getService();
            service.resumeFromUi();
            refresh();
        }
        @Override public void onServiceDisconnected(ComponentName name) {
            service = null;
            refresh();
        }
    };

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("pending", pending);
    }

    @Override protected void onStart() {
        super.onStart();
        started = true;
        bindService(new Intent(this, PanelService.class), connection, Context.BIND_AUTO_CREATE);
        refresh();
    }

    @Override protected void onStop() {
        started = false;
        ui.removeCallbacksAndMessages(null);
        unbindService(connection);
        service = null;
        super.onStop();
    }

    private void refresh() {
        if (!started) return;
        if (service != null) service.probeWidgetForUi();
        boolean bound = service != null && service.bound();
        boolean ready = bound && service.available();
        findViewById(R.id.scenes).setVisibility(!bound && service != null ? View.VISIBLE : View.GONE);
        findViewById(R.id.controls).setVisibility(bound ? View.VISIBLE : View.GONE);
        findViewById(R.id.on).setEnabled(ready);
        findViewById(R.id.off).setEnabled(ready);
        findViewById(R.id.controls).setAlpha(ready ? 1f : .5f);
        setLabel(status, service == null ? R.string.loading : service.status());
        int last = service == null ? 0 : service.last();
        TextView label = findViewById(R.id.last);
        label.setVisibility(last == 0 ? View.GONE : View.VISIBLE);
        if (last != 0) setLabel(label, last);
        TextView access = findViewById(R.id.access);
        access.setVisibility(bound ? View.VISIBLE : View.GONE);
        setLabel(access, PanelAccess.enabled() ? R.string.adjustments_on : R.string.adjustments_off);
        boolean configured = service != null && service.configured();
        link.setVisibility(configured ? View.VISIBLE : View.GONE);
        setLabel(link, service != null && service.enabled() ? R.string.pause : R.string.start);
        nightSleep.setVisibility(configured ? View.VISIBLE : View.GONE);
        if (service != null) {
            setLabel(nightSleep, service.nightSleepEnabled()
                    ? R.string.night_sleep_on : R.string.night_sleep_off);
        }
        ui.removeCallbacksAndMessages(null);
        ui.postDelayed(this::refresh, 800);
    }

    private void setLabel(TextView label, int id) {
        String next = getString(id);
        if (!next.contentEquals(label.getText())) label.setText(next);
    }

    private void run(boolean on) {
        if (service != null && service.available()) service.runScene(on);
        refresh();
    }

    private void bindWidget() {
        if (pending != 0) return;
        if (manager.getInstalledProviders().stream().noneMatch(p -> PanelWidget.PROVIDER.equals(p.provider))) {
            status.setText(R.string.missing);
            return;
        }
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 310);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 350);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 196);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 240);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY,
                AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN);
        pending = host.allocateAppWidgetId();
        if (manager.bindAppWidgetIdIfAllowed(pending, PanelWidget.PROVIDER, options)) {
            configure();
            return;
        }
        Intent intent = new Intent(AppWidgetManager.ACTION_APPWIDGET_BIND);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, pending);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_PROVIDER, PanelWidget.PROVIDER);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_OPTIONS, options);
        startActivityForResult(intent, BIND);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (pending == 0 || (request != BIND && request != CONFIGURE)) return;
        if (result != RESULT_OK) complete(false);
        else if (request == BIND) configure();
        else complete(true);
    }

    private void configure() {
        AppWidgetProviderInfo info = manager.getAppWidgetInfo(pending);
        if (info == null || !PanelWidget.PROVIDER.equals(info.provider)) {
            complete(false);
        } else if (info.configure == null) {
            complete(true);
        } else {
            try {
                host.startAppWidgetConfigureActivityForResult(this, pending, 0, CONFIGURE, null);
            } catch (RuntimeException e) {
                complete(false);
            }
        }
    }

    private void complete(boolean success) {
        if (!success) host.deleteAppWidgetId(pending);
        pending = 0;
        if (success && service != null) service.refreshBinding();
        refresh();
    }
}
