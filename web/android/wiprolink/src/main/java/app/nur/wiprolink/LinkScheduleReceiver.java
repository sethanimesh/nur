package app.nur.wiprolink;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Handles zero-wakelock AlarmManager quiet-hours transitions and clock/timezone changes. */
public final class LinkScheduleReceiver extends BroadcastReceiver {
    static final String ACTION_BOUNDARY = "app.nur.wiprolink.ACTION_QUIET_BOUNDARY";

    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (!ACTION_BOUNDARY.equals(action)
                && !Intent.ACTION_TIME_CHANGED.equals(action)
                && !Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            return;
        }
        PanelService.syncSchedule(context);
    }
}
