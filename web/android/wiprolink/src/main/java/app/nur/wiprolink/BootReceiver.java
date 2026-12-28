package app.nur.wiprolink;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Resume only an explicitly enabled installation, honoring night quiet-hours sleep. */
public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        PanelService.syncSchedule(context);
    }
}
