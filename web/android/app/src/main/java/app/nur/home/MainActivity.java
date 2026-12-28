package app.nur.home;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {
    private static final long STOP_WEBVIEW_PAUSE_DELAY_MS = 250L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MotionWakeController motionWake;
    private boolean webViewPausedByStandby;
    private boolean activityResumed;
    private boolean pendingMotionWake;
    private final Runnable pauseWebViewOnStopRunnable =
            () -> {
                if (!activityResumed) {
                    pauseWebViewForStandby();
                }
            };

    MotionWakeController getMotionWake() {
        return motionWake;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceSettingsPlugin.class);
        registerPlugin(MotionWakePlugin.class);
        super.onCreate(savedInstanceState);
        configureConsoleWindow();
        pendingMotionWake = isMotionWakeIntent(getIntent());
        motionWake =
                new MotionWakeController(
                        this,
                        this::applyImmersive,
                        this::pauseWebViewForStandby,
                        this::resumeWebViewFromStandby);
        attachPluginEventSink();
        motionWake.attach();
        applyImmersive();
    }

    @Override
    public void onResume() {
        mainHandler.removeCallbacks(pauseWebViewOnStopRunnable);
        resumeWebViewFromStandby();
        super.onResume();
        activityResumed = true;
        dismissNonSecureKeyguard();
        applyImmersive();
        if (motionWake != null) {
            boolean fromMotion =
                    pendingMotionWake || MotionWakeService.consumePendingMotionWake(this);
            pendingMotionWake = false;
            motionWake.onResume(fromMotion);
            MotionWakeService.releaseScreenWakeLockEarly();
        }
    }

    @Override
    public void onPause() {
        activityResumed = false;
        if (motionWake != null) {
            motionWake.onPause();
        }
        super.onPause();
    }

    @Override
    public void onStop() {
        super.onStop();
        if (!activityResumed && !webViewPausedByStandby) {
            mainHandler.removeCallbacks(pauseWebViewOnStopRunnable);
            mainHandler.postDelayed(pauseWebViewOnStopRunnable, STOP_WEBVIEW_PAUSE_DELAY_MS);
        }
    }

    @Override
    public void onDestroy() {
        activityResumed = false;
        mainHandler.removeCallbacks(pauseWebViewOnStopRunnable);
        resumeWebViewFromStandby();
        if (motionWake != null) {
            motionWake.onDestroy();
        }
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        boolean fromMotion = isMotionWakeIntent(intent);
        if (activityResumed && motionWake != null) {
            pendingMotionWake = false;
            if (fromMotion && motionWake.isMotionWoken() && !motionWake.isInStandby()) {
                return;
            }
            motionWake.wake(fromMotion);
        } else {
            pendingMotionWake = fromMotion;
        }
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (motionWake != null && motionWake.onDispatchTouchEvent(ev)) {
            return true;
        }
        return super.dispatchTouchEvent(ev);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (motionWake != null && motionWake.onDispatchKeyEvent(event)) {
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersive();
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyImmersive();
    }

    void applyThemeChrome(String theme) {
        int bgColor;
        boolean lightBars;
        if ("limestone".equals(theme)) {
            bgColor = Color.parseColor("#F4F0E8");
            lightBars = true;
        } else if ("teal".equals(theme)) {
            bgColor = Color.parseColor("#051616");
            lightBars = false;
        } else {
            bgColor = Color.BLACK;
            lightBars = false;
        }
        Window window = getWindow();
        if (window == null) return;
        window.setBackgroundDrawable(new ColorDrawable(bgColor));
        window.setStatusBarColor(bgColor);
        window.setNavigationBarColor(bgColor);
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(lightBars);
            controller.setAppearanceLightNavigationBars(lightBars);
        }
    }

    private void attachPluginEventSink() {
        if (getBridge() == null || motionWake == null) return;
        PluginHandle handle = getBridge().getPlugin("MotionWake");
        if (handle != null && handle.getInstance() instanceof MotionWakePlugin) {
            motionWake.setEventSink((MotionWakePlugin) handle.getInstance());
        }
    }

    private void pauseWebViewForStandby() {
        if (webViewPausedByStandby || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        webViewPausedByStandby = true;
        webView.onPause();
        webView.pauseTimers();
    }

    private void resumeWebViewFromStandby() {
        if (!webViewPausedByStandby) return;
        webViewPausedByStandby = false;
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        webView.resumeTimers();
        webView.onResume();
    }

    private static boolean isMotionWakeIntent(Intent intent) {
        return intent != null
                && MotionWakeService.WAKE_REASON_MOTION.equals(
                        intent.getStringExtra(MotionWakeService.EXTRA_WAKE_REASON));
    }

    @SuppressWarnings("deprecation")
    private void configureConsoleWindow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow()
                    .addFlags(
                            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                                    | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
        }
        dismissNonSecureKeyguard();
        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.BLACK));
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        WindowCompat.setDecorFitsSystemWindows(window, false);
    }

    private void dismissNonSecureKeyguard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (km != null && km.isKeyguardLocked() && !km.isDeviceSecure()) {
            km.requestDismissKeyguard(this, null);
        }
    }

    @SuppressWarnings("deprecation")
    private void applyImmersive() {
        View decor = getWindow().getDecorView();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), decor);
        if (controller != null) {
            controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }
}
