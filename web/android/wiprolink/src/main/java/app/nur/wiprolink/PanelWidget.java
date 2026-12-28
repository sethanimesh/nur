package app.nur.wiprolink;

import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.database.DataSetObserver;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.GridView;
import android.widget.RemoteViews;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * Host only the Wipro Next Tap-to-Run widget. All interaction with Android views
 * happens on the main looper. The host is laid out locally, without an overlay.
 */
final class PanelWidget {
    static final int HOST = 842;
    static final ComponentName PROVIDER = new ComponentName("wipro.com",
            "com.thingclips.smart.scene.widget.SceneAppWidget");

    private static final long[] PROBE_DELAYS_MS = { 350L, 900L, 1800L, 3200L, 6000L };

    private final Context context;
    private final Runnable onStateChanged;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final AppWidgetHost host;
    private AppWidgetHostView root;
    private boolean listening;
    private boolean busy;
    private boolean cachedReady;
    private int probeStep;
    private BaseAdapter observedAdapter;
    private BaseAdapter refreshing;
    private BaseAdapter refreshed;
    private final DataSetObserver readyObserver = new DataSetObserver() {
        @Override public void onChanged() {
            handler.post(() -> {
                if (root != null && !busy && refreshing == null) probeReadyNow();
            });
        }
        @Override public void onInvalidated() {
            handler.post(() -> {
                if (root != null && !busy && refreshing == null) recheck();
            });
        }
    };
    private final DataSetObserver observer = new DataSetObserver() {
        @Override public void onChanged() { finishRefresh(true); }
        @Override public void onInvalidated() { finishRefresh(false); }
    };

    PanelWidget(Context context, Runnable onStateChanged) {
        this.context = context;
        this.onStateChanged = onStateChanged;
        host = new AppWidgetHost(context, HOST) {
            @Override protected AppWidgetHostView onCreateView(
                    Context ctx, int appWidgetId, AppWidgetProviderInfo info) {
                return new AppWidgetHostView(ctx) {
                    @Override public void updateAppWidget(RemoteViews remoteViews) {
                        super.updateAppWidget(remoteViews);
                        onWidgetUpdated();
                    }
                };
            }
        };
    }

    boolean start() {
        stop();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : host.getAppWidgetIds()) {
            AppWidgetProviderInfo info = manager.getAppWidgetInfo(id);
            if (info == null || !PROVIDER.equals(info.provider)) continue;
            host.startListening();
            listening = true;
            root = host.createView(context, id, info);
            root.updateAppWidgetSize(null, 310, 196, 350, 240);
            recheck();
            return true;
        }
        return false;
    }

    void stop() {
        handler.removeCallbacksAndMessages(null);
        detachReadyObserver();
        finishRefresh(false);
        refreshed = null;
        if (listening) host.stopListening();
        listening = false;
        busy = false;
        cachedReady = false;
        probeStep = 0;
        root = null;
    }

    private void onWidgetUpdated() {
        handler.post(() -> {
            if (root == null || busy || refreshing != null) return;
            recheck();
        });
    }

    private void observeAdapter(GridView grid) {
        BaseAdapter next = (grid != null && grid.getAdapter() instanceof BaseAdapter adapter)
                ? adapter : null;
        if (next == observedAdapter) return;
        detachReadyObserver();
        if (next != null) {
            next.registerDataSetObserver(readyObserver);
            observedAdapter = next;
        }
    }

    private void detachReadyObserver() {
        if (observedAdapter != null) {
            try {
                observedAdapter.unregisterDataSetObserver(readyObserver);
            } catch (IllegalStateException ignored) {}
            observedAdapter = null;
        }
    }

    boolean bound() { return root != null; }
    boolean busy() { return busy; }

    /** Zero-layout cached readiness check for idle event-driven availability updates. */
    boolean ready() {
        return !busy && refreshing == null && root != null && cachedReady;
    }

    /** Give a recovering widget the same bounded loading time as an initial bind. */
    void recheck() {
        if (root == null || busy || refreshing != null) return;
        handler.removeCallbacks(probeRunnable);
        probeStep = 0;
        if (!probeReadyNow()) scheduleNextProbe();
    }

    /** Measures and inspects the hosted widget on demand (initial bind, active command, or UI). */
    boolean probeReadyNow() {
        GridView grid = grid();
        observeAdapter(grid);
        boolean next = !busy && refreshing == null && PanelScenes.index(read(grid), true) >= 0;
        if (next != cachedReady) {
            cachedReady = next;
            notifyChanged();
        }
        return next;
    }

    private final Runnable probeRunnable = () -> {
        if (root == null || busy) return;
        if (!probeReadyNow()) {
            scheduleNextProbe();
        }
    };

    private void scheduleNextProbe() {
        if (probeStep >= PROBE_DELAYS_MS.length) return;
        long delay = PROBE_DELAYS_MS[probeStep++];
        handler.removeCallbacks(probeRunnable);
        handler.postDelayed(probeRunnable, delay);
    }

    private void notifyChanged() {
        if (onStateChanged != null) onStateChanged.run();
    }

    // Android releases an idle collection widget's remote adapter. Rebind before
    // dispatch so the grid is current and short-lived result labels can arrive.
    void refreshScenes() {
        GridView grid = grid();
        refreshed = null;
        if (busy || refreshing != null || grid == null
                || !(grid.getAdapter() instanceof BaseAdapter adapter)) return;
        refreshing = adapter;
        adapter.registerDataSetObserver(observer);
        handler.postDelayed(refreshTimeout, 1250);
        adapter.notifyDataSetChanged();
    }

    private final Runnable refreshTimeout = () -> finishRefresh(false);

    private void finishRefresh(boolean changed) {
        if (refreshing == null) return;
        refreshed = changed ? refreshing : null;
        refreshing.unregisterDataSetObserver(observer);
        refreshing = null;
        handler.removeCallbacks(refreshTimeout);
        if (changed) {
            probeReadyNow();
        }
    }

    /** A successful callback means Wipro displayed Done for the selected scene. */
    void execute(boolean on, Consumer<Boolean> result) {
        if (busy || refreshing != null || root == null) {
            result.accept(false);
            return;
        }
        GridView grid = grid();
        // An expired refresh or a replaced grid must never use old scene positions.
        BaseAdapter fresh = refreshed;
        refreshed = null;
        int index = PanelScenes.index(read(grid), on);
        if (index < 0 || fresh == null || grid.getAdapter() != fresh
                || grid.getOnItemClickListener() == null) {
            result.accept(false);
            return;
        }
        busy = true;
        View item = grid.getChildAt(index);
        if (!grid.performItemClick(item, index, grid.getItemIdAtPosition(index))) {
            busy = false;
            result.accept(false);
            return;
        }
        long started = SystemClock.elapsedRealtime();
        handler.post(new Runnable() {
            int nextRefresh = 800;
            @Override public void run() {
                GridView current = grid();
                long elapsed = SystemClock.elapsedRealtime() - started;
                boolean ok = PanelScenes.acknowledged(read(current), on, index);
                if (!ok && elapsed < 3500) {
                    // Refresh data only. Never send a second tap to recover an acknowledgement.
                    if (elapsed >= nextRefresh && current != null
                            && current.getAdapter() instanceof BaseAdapter adapter) {
                        nextRefresh += 800;
                        adapter.notifyDataSetChanged();
                    }
                    handler.postDelayed(this, 50);
                    return;
                }
                busy = false;
                result.accept(ok);
            }
        });
    }

    private GridView grid() {
        if (root == null) return null;
        float density = context.getResources().getDisplayMetrics().density;
        int width = Math.round(320 * density);
        int height = Math.round(216 * density);
        root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        root.layout(0, 0, width, height);
        return find(root, GridView.class);
    }

    private static List<String> read(GridView grid) {
        List<String> labels = new ArrayList<>(2);
        if (grid == null || grid.getCount() != 2 || grid.getChildCount() != 2
                || grid.getFirstVisiblePosition() != 0) return labels;
        for (int pos = 0; pos < 2; pos++) {
            TextView label = find(grid.getChildAt(pos), TextView.class);
            if (label == null) return new ArrayList<>();
            labels.add(label.getText().toString());
        }
        return labels;
    }

    private static <T extends View> T find(View root, Class<T> type) {
        if (type.isInstance(root)) return type.cast(root);
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int i = 0; i < group.getChildCount(); i++) {
                T match = find(group.getChildAt(i), type);
                if (match != null) return match;
            }
        }
        return null;
    }
}
