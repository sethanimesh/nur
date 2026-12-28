package app.nur.home;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MotionWake")
public class MotionWakePlugin extends Plugin implements MotionWakeController.EventSink {
    @Override
    public void load() {
        super.load();
        Activity activity = getActivity();
        if (activity instanceof MainActivity) {
            MotionWakeController controller = ((MainActivity) activity).getMotionWake();
            if (controller != null) {
                controller.setEventSink(this);
            }
        }
    }

    @Override
    public void onAmbientThemeChanged(String theme, float lux, String condition) {
        JSObject payload = new JSObject();
        payload.put("theme", theme);
        payload.put("lux", Math.round(lux * 10f) / 10.0);
        payload.put("condition", condition);
        notifyListeners("ambientTheme", payload);
    }

    @Override
    public void onStandbyStateChanged(boolean standby, boolean charging) {
        JSObject payload = new JSObject();
        payload.put("standby", standby);
        payload.put("charging", charging);
        notifyListeners("standbyState", payload);
    }

    @PluginMethod
    public void getConfig(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof MainActivity)) {
            call.reject("Activity unavailable");
            return;
        }
        activity.runOnUiThread(
                () -> {
                    MotionWakeController controller = ((MainActivity) activity).getMotionWake();
                    if (controller == null) {
                        call.reject("Power controller unavailable");
                        return;
                    }
                    call.resolve(toJSObject(controller.getConfig()));
                });
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        applyConfigUpdate(call);
    }

    @PluginMethod
    public void updateConfig(PluginCall call) {
        applyConfigUpdate(call);
    }

    private void applyConfigUpdate(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof MainActivity)) {
            call.reject("Activity unavailable");
            return;
        }
        String standbyMode = call.getString("standbyMode");
        Boolean legacyEnabled = call.getBoolean("enabled");
        Integer timeoutSeconds = call.getInt("timeoutSeconds");
        Boolean keepTapWhileCharging = call.getBoolean("keepTapWhileCharging");
        String motionWakeSchedule = call.getString("motionWakeSchedule");
        Boolean motionWakeEnabled = call.getBoolean("motionWakeEnabled");
        Integer quietStartMinutes = call.getInt("quietStartMinutes");
        Integer quietEndMinutes = call.getInt("quietEndMinutes");
        Boolean quietHoursWhileCharging = call.getBoolean("quietHoursWhileCharging");
        String sensitivity =
                call.getString("sensitivity") != null
                        ? call.getString("sensitivity")
                        : call.getString("motionSensitivity");
        String brightnessMode = call.getString("brightnessMode");
        Boolean adaptiveBrightness = call.getBoolean("adaptiveBrightness");
        String brightnessLevel = call.getString("brightnessLevel");
        Integer brightnessOffset = call.getInt("brightnessOffset");
        Integer manualBrightness = call.getInt("manualBrightness");
        Boolean autoThemeEnabled = call.getBoolean("autoThemeEnabled");
        Boolean instantSleepEnabled = call.getBoolean("instantSleepEnabled");

        activity.runOnUiThread(
                () -> {
                    MotionWakeController controller = ((MainActivity) activity).getMotionWake();
                    if (controller == null) {
                        call.reject("Power controller unavailable");
                        return;
                    }
                    MotionWakeController.Config updated =
                            controller.updateConfig(
                                    standbyMode,
                                    legacyEnabled,
                                    timeoutSeconds,
                                    keepTapWhileCharging,
                                    motionWakeSchedule,
                                    motionWakeEnabled,
                                    quietStartMinutes,
                                    quietEndMinutes,
                                    quietHoursWhileCharging,
                                    sensitivity,
                                    brightnessMode,
                                    adaptiveBrightness,
                                    brightnessLevel,
                                    brightnessOffset,
                                    manualBrightness,
                                    autoThemeEnabled,
                                    instantSleepEnabled);
                    call.resolve(toJSObject(updated));
                });
    }

    @PluginMethod
    public void requestDeviceAdmin(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }
        if (NurDeviceAdminReceiver.isAdminActive(activity)) {
            JSObject res = new JSObject();
            res.put("active", true);
            call.resolve(res);
            return;
        }
        Intent intent = new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN);
        intent.putExtra(
                DevicePolicyManager.EXTRA_DEVICE_ADMIN,
                NurDeviceAdminReceiver.componentName(activity));
        intent.putExtra(
                DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                "Allows Nur to turn off the screen immediately on sleep for maximum battery savings.");
        try {
            startActivityForResult(call, intent, "onDeviceAdminResult");
        } catch (RuntimeException ex) {
            call.reject("Unable to request Device Admin: " + ex.getMessage());
        }
    }

    @ActivityCallback
    private void onDeviceAdminResult(PluginCall call, ActivityResult result) {
        Activity activity = getActivity();
        boolean active = activity != null && NurDeviceAdminReceiver.isAdminActive(activity);
        if (!active && activity instanceof MainActivity) {
            activity.runOnUiThread(
                    () -> {
                        MotionWakeController controller = ((MainActivity) activity).getMotionWake();
                        if (controller != null) {
                            controller.setInstantSleepEnabled(false);
                        }
                    });
        }
        JSObject res = new JSObject();
        res.put("active", active);
        call.resolve(res);
    }

    @PluginMethod
    public void disableDeviceAdmin(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }
        activity.runOnUiThread(
                () -> {
                    NurDeviceAdminReceiver.removeAdminIfActive(activity);
                    if (activity instanceof MainActivity) {
                        MotionWakeController controller = ((MainActivity) activity).getMotionWake();
                        if (controller != null) {
                            controller.setInstantSleepEnabled(false);
                        }
                    }
                    JSObject res = new JSObject();
                    res.put("active", NurDeviceAdminReceiver.isAdminActive(activity));
                    call.resolve(res);
                });
    }

    @PluginMethod
    public void enterStandby(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof MainActivity)) {
            call.reject("Activity unavailable");
            return;
        }
        int delayMs = call.getInt("delayMs", 300);
        activity.runOnUiThread(
                () -> {
                    MotionWakeController controller = ((MainActivity) activity).getMotionWake();
                    if (controller == null) {
                        call.reject("Power controller unavailable");
                        return;
                    }
                    controller.enterStandbyNow(delayMs);
                    call.resolve();
                });
    }

    @PluginMethod
    public void setChromeTheme(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof MainActivity)) {
            call.resolve();
            return;
        }
        String theme = call.getString("theme", "obsidian");
        activity.runOnUiThread(
                () -> {
                    ((MainActivity) activity).applyThemeChrome(theme);
                    call.resolve();
                });
    }

    private static JSObject toJSObject(MotionWakeController.Config config) {
        JSObject obj = new JSObject();
        obj.put("standbyMode", config.standbyMode.key);
        obj.put("enabled", config.standbyMode != MotionWakeController.StandbyMode.SYSTEM);
        obj.put("timeoutSeconds", config.timeoutSeconds);
        obj.put("keepTapWhileCharging", config.keepTapWhileCharging);
        obj.put("motionWakeEnabled", config.motionWakeEnabled);
        obj.put("motionWakeSchedule", config.motionWakeSchedule.key);
        obj.put("quietStartMinutes", config.quietStartMinutes);
        obj.put("quietEndMinutes", config.quietEndMinutes);
        obj.put("quietHoursWhileCharging", config.quietHoursWhileCharging);
        obj.put("inQuietHours", config.inQuietHours);
        obj.put("wakeTriggerType", config.wakeTriggerType.key);
        obj.put("sensitivity", config.sensitivity.key);
        obj.put("motionSensitivity", config.sensitivity.key);
        obj.put("brightnessMode", config.brightnessMode.key);
        obj.put("adaptiveBrightness", config.adaptiveBrightness);
        obj.put("brightnessLevel", config.brightnessLevel.key);
        obj.put("brightnessOffset", config.brightnessOffset);
        obj.put("manualBrightness", config.manualBrightness);
        obj.put("screenBrightness", config.screenBrightness);
        obj.put("autoThemeEnabled", config.autoThemeEnabled);
        obj.put("instantSleepEnabled", config.instantSleepEnabled);
        obj.put("deviceAdminActive", config.deviceAdminActive);
        obj.put("inStandby", config.inStandby);
        obj.put("lightSensorAvailable", config.lightSensorAvailable);
        obj.put("motionSensorAvailable", config.motionSensorAvailable);
        obj.put("sensorAvailable", config.motionSensorAvailable);
        obj.put("hardwareWakeTriggerAvailable", config.hardwareWakeTriggerAvailable);
        obj.put("isCharging", config.isCharging);
        obj.put("batteryLevel", config.batteryLevel);
        obj.put("systemScreenTimeoutMs", config.systemScreenTimeoutMs);
        obj.put(
                "ambientLux",
                config.ambientLux >= 0f ? Math.round(config.ambientLux * 10f) / 10.0 : -1);
        obj.put("ambientCondition", config.ambientCondition);
        if (config.ambientTheme != null) {
            obj.put("ambientTheme", config.ambientTheme);
        }
        return obj;
    }
}
