package app.nur.wiprolink;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * Optional, user-enabled access to the Wipro Next light panel. Idle events
 * are ignored. No screenshots, arbitrary text entry, coordinates from the
 * network, global navigation actions or other apps' controls are supported.
 */
public final class PanelAccess extends AccessibilityService {
    private static final String WIPRO = "wipro.com";
    private static final String NUR = "app.nur.home";
    private static final String TARGET = "Smart Panel 10w";
    private static WeakReference<PanelAccess> active = new WeakReference<>(null);

    static final class Reading {
        final int brightness;
        final int kelvin;
        final String mode;
        Reading(int brightness, int kelvin, String mode) {
            this.brightness = brightness;
            this.kelvin = kelvin;
            this.mode = mode;
        }
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Job job;

    @Override protected void onServiceConnected() {
        super.onServiceConnected();
        AccessibilityServiceInfo info = getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS
                | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
        info.packageNames = new String[]{WIPRO};
        setServiceInfo(info);
        active = new WeakReference<>(this);
    }

    static boolean enabled() { return active.get() != null; }

    static boolean canAdjust() {
        PanelAccess access = active.get();
        if (access == null || access.job != null || !access.interactive()) return false;
        String foreground = access.foregroundPackage();
        return NUR.equals(foreground) || WIPRO.equals(foreground)
                || access.getPackageName().equals(foreground);
    }

    private String foregroundPackage() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return null;
        try {
            return String.valueOf(root.getPackageName());
        } finally {
            root.recycle();
        }
    }

    static void adjust(PanelCommand command, Consumer<Reading> callback) {
        PanelAccess access = active.get();
        if (access == null || access.job != null || !command.adjustment() || !access.interactive()) {
            callback.accept(null);
            return;
        }
        access.job = access.new Job(command, callback);
        access.job.start();
    }

    static void cancel() {
        PanelAccess access = active.get();
        if (access != null && access.job != null) access.job.finish(null);
    }

    private boolean interactive() {
        return getSystemService(PowerManager.class).isInteractive()
                && !getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        // No ambient monitoring. Only a live adjustment requests a Wipro window.
    }

    @Override public void onInterrupt() { if (job != null) job.finish(null); }

    @Override public void onDestroy() {
        onInterrupt();
        if (active.get() == this) active.clear();
        super.onDestroy();
    }

    private boolean bringForward(String name) {
        Intent launch = getPackageManager().getLaunchIntentForPackage(name);
        if (launch == null) return false;
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
        try {
            startActivity(launch);
            return true;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    /** A single short-lived adjustment. Only one gesture can be in flight. */
    private final class Job implements Runnable {
        final PanelCommand request;
        final Consumer<Reading> callback;
        final long deadline = SystemClock.elapsedRealtime() + 6500;
        final Runnable timeout = () -> finish(null);
        String returnTo;
        boolean opening;
        boolean enteredPanel;
        boolean toWhite;
        boolean toScenes;
        boolean touchedLevel;
        boolean touchedTone;
        boolean touchedScene;
        int level;
        int kelvin;

        Job(PanelCommand request, Consumer<Reading> callback) {
            this.request = request;
            this.callback = callback;
        }

        void start() {
            // A cancelled or missing gesture callback must not block future power commands.
            handler.postDelayed(timeout, 6500);
            String pkg = foregroundPackage();
            if (NUR.equals(pkg) || getPackageName().equals(pkg)) {
                returnTo = pkg;
                if (!bringForward(WIPRO)) { finish(null); return; }
            } else if (!WIPRO.equals(pkg)) {
                finish(null);
                return;
            }
            later(80);
        }

        void later(long delay) {
            if (job == this) handler.postDelayed(this, delay);
        }

        @Override public void run() {
            if (job != this) return;
            if (SystemClock.elapsedRealtime() >= deadline || !interactive()) { finish(null); return; }
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null || !WIPRO.contentEquals(String.valueOf(root.getPackageName()))) {
                if (root != null) root.recycle();
                if (enteredPanel) finish(null); else later(80);
                return;
            }
            try {
                Window ui = new Window(root);
                if (!ui.isPanel()) {
                    if (enteredPanel) { finish(null); return; }
                    if (!opening && ui.device != null && ui.deviceCount == 1 && ui.allDevices) {
                        opening = true;
                        tap(ui, ui.device, ui.device.exactCenterX(), ui.device.exactCenterY(), 250);
                    } else later(130);
                    return;
                }
                enteredPanel = true;
                if (ui.slider != null && ui.level > 0 && ui.validSlider()) {
                    level = ui.level;
                    if (ui.knob != null && ui.dial != null) kelvin = ui.temperature();
                    if (request.brightness > 0 && level != request.brightness) {
                        if (touchedLevel) { later(75); return; }
                        touchedLevel = true;
                        float x = ui.slider.left + ui.slider.width() * PanelDial.position(request.brightness);
                        tap(ui, ui.slider, x, ui.slider.exactCenterY(), 135);
                        return;
                    }
                    if (request.scene()) {
                        if (toScenes) { later(80); return; }
                        toScenes = true;
                        tap(ui, ui.scenes, ui.scenes.exactCenterX(), ui.scenes.exactCenterY(), 220);
                        return;
                    }
                    if (!touchedTone && (request.kelvin > 0 || PanelCommand.WHITE.equals(request.mode))) {
                        if (ui.dial == null || kelvin == 0) { later(90); return; }
                        touchedTone = true;
                        double theta = PanelDial.angle(request.kelvin > 0 ? request.kelvin : kelvin);
                        double radius = ui.dial.width() * 0.39;
                        tap(ui, ui.dial, (float)(ui.cx() + radius * Math.sin(theta)),
                                (float)(ui.cy() - radius * Math.cos(theta)), 145);
                        return;
                    }
                    if (request.kelvin > 0 && Math.abs(kelvin - request.kelvin) > 30) {
                        later(80);
                        return;
                    }
                    finish(new Reading(level, kelvin, PanelCommand.WHITE));
                    return;
                }
                if (ui.allScenes()) {
                    if (!request.scene() || (request.brightness != 0 && level == 0)) {
                        if (toWhite) { later(80); return; }
                        toWhite = true;
                        tap(ui, ui.white, ui.white.exactCenterX(), ui.white.exactCenterY(), 220);
                        return;
                    }
                    Rect icon = ui.sceneIcon(request.mode);
                    if (icon == null) { later(100); return; }
                    if (!touchedScene) {
                        touchedScene = true;
                        tap(ui, icon, icon.exactCenterX(), icon.exactCenterY(), 240);
                    } else {
                        // The Wipro scene page exposes names but no selected flag.
                        finish(new Reading(level, kelvin, request.mode));
                    }
                    return;
                }
                later(100);
            } catch (RuntimeException invalidWindow) {
                finish(null);
            } finally {
                root.recycle();
            }
        }

        void tap(Window ui, Rect target, float x, float y, int settle) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null) { finish(null); return; }
            try {
                if (root.getWindowId() != ui.windowId || !interactive()
                        || !WIPRO.contentEquals(String.valueOf(root.getPackageName()))
                        || !target.contains((int)x, (int)y)
                        || !ui.sameTarget(new Window(root), target, request.mode)) {
                    finish(null);
                    return;
                }
            } finally {
                root.recycle();
            }
            Path point = new Path();
            point.moveTo(x, y);
            GestureDescription gesture = new GestureDescription.Builder()
                    .addStroke(new GestureDescription.StrokeDescription(point, 0, 55)).build();
            if (!dispatchGesture(gesture, new GestureResultCallback() {
                @Override public void onCompleted(GestureDescription description) { later(settle); }
                @Override public void onCancelled(GestureDescription description) { finish(null); }
            }, handler)) finish(null);
        }

        void finish(Reading result) {
            if (job != this) return;
            handler.removeCallbacks(this);
            handler.removeCallbacks(timeout);
            job = null;
            if (returnTo != null && interactive() && WIPRO.equals(foregroundPackage())) {
                bringForward(returnTo);
            }
            callback.accept(result);
        }
    }

    /** Use visible, named controls and their current bounds. Do not retain nodes. */
    private static final class Window {
        final int windowId;
        final Rect screen = new Rect();
        final List<Rect> images = new ArrayList<>();
        final Rect[] names = new Rect[PanelCommand.MODES.size()];
        Rect device;
        int deviceCount;
        boolean allDevices;
        int titleCount;
        Rect top;
        Rect title;
        Rect white;
        Rect scenes;
        Rect slider;
        Rect knob;
        Rect dial;
        int level;
        int visited;

        Window(AccessibilityNodeInfo root) {
            windowId = root.getWindowId();
            root.getBoundsInScreen(screen);
            visit(root, 0);
        }

        private void visit(AccessibilityNodeInfo node, int depth) {
            if (depth > 32 || ++visited > 450 || node.isPassword()
                    || !WIPRO.contentEquals(String.valueOf(node.getPackageName()))) return;
            Rect box = new Rect();
            node.getBoundsInScreen(box);
            if (!box.isEmpty() && screen.contains(box)) {
                String desc = String.valueOf(node.getContentDescription());
                String clazz = String.valueOf(node.getClassName());
                CharSequence text = node.getText();
                if ("TopBar_Btn_Title".equals(desc)) top = box;
                if ("Tabs_0".equals(desc)) white = box;
                if ("Tabs_1".equals(desc)) scenes = box;
                if ("numberSlider".equals(desc)) slider = box;
                if ("android.widget.ImageView".equals(clazz)) images.add(box);
                if (text != null) {
                    if ("All Devices".contentEquals(text)) allDevices = true;
                    if (TARGET.contentEquals(text)) {
                        if ("wipro.com:id/deviceName".equals(node.getViewIdResourceName())) {
                            deviceCount++;
                            device = box;
                        } else {
                            title = box;
                            titleCount++;
                        }
                    }
                    int idx = PanelCommand.MODES.indexOf(text.toString());
                    if (idx > 0) names[idx] = box;
                    if (text.length() <= 4 && text.toString().matches("([1-9][0-9]?|100)%")) {
                        level = Integer.parseInt(text.subSequence(0, text.length() - 1).toString());
                    }
                }
                if (("android.view.View".equals(clazz) || "android.view.ViewGroup".equals(clazz)) && box.width() > screen.width() * .70
                        && box.height() > box.width() * .90 && box.height() < box.width() * 1.05) {
                    dial = box;
                }
                if ("android.view.ViewGroup".equals(clazz) && box.width() > screen.width() * .14
                        && box.width() < screen.width() * .18 && Math.abs(box.height() - box.width()) < 4
                        && box.top > screen.top + screen.height() * .18 && box.bottom < screen.top + screen.height() * .77) {
                    knob = box;
                }
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) {
                    visit(child, depth + 1);
                    child.recycle();
                }
            }
        }

        boolean isPanel() {
            return titleCount == 1 && top != null && top.contains(title)
                    && white != null && scenes != null && white.right <= scenes.left + 2
                    && white.top > top.bottom && screen.height() > screen.width();
        }

        // Recheck the precise control after any layout or tab transition, just
        // before sending a touch. A matching window title alone is insufficient.
        boolean sameTarget(Window check, Rect target, String mode) {
            if (!screen.equals(check.screen)) return false;
            if (target == device) {
                return check.allDevices && check.deviceCount == 1 && target.equals(check.device);
            }
            if (!check.isPanel()) return false;
            if (target == white) return target.equals(check.white) && check.allScenes();
            if (target == scenes) return target.equals(check.scenes) && check.slider != null && check.validSlider();
            if (target == slider) return target.equals(check.slider) && check.validSlider();
            if (target == dial) return target.equals(check.dial) && check.knob != null
                    && check.slider != null && check.validSlider() && check.temperature() != 0;
            return check.allScenes() && mode != null && target.equals(check.sceneIcon(mode));
        }

        boolean allScenes() {
            for (int i = 1; i < names.length; i++) if (names[i] == null) return false;
            return true;
        }

        boolean validSlider() {
            return slider.top > white.bottom && slider.width() > screen.width() * .70
                    && slider.height() < slider.width() * .18 && slider.height() > 0;
        }

        Rect sceneIcon(String name) {
            int index = PanelCommand.MODES.indexOf(name);
            if (index <= 0 || names[index] == null) return null;
            Rect label = names[index];
            Rect match = null;
            for (Rect box : images) {
                if (Math.abs(box.centerX() - label.centerX()) < box.width() * .1
                        && box.bottom <= label.top && label.top - box.bottom < box.height() * .5) {
                    if (match != null) return null;
                    match = box;
                }
            }
            return match;
        }

        float cx() { return dial.exactCenterX(); }
        float cy() { return dial.top + dial.width() / 2f; }

        int temperature() {
            double dx = knob.exactCenterX() - cx();
            double dy = knob.exactCenterY() - cy();
            double radius = Math.hypot(dx, dy) / dial.width();
            if (radius < .34 || radius > .43 || dial.bottom >= slider.top) return 0;
            return PanelDial.kelvin(dx, dy);
        }
    }
}
