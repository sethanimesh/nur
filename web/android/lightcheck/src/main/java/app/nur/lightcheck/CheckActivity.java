package app.nur.lightcheck;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

public final class CheckActivity extends Activity {
    private EditText address;
    private TextView status;
    private TextView note;
    private TextView detail;
    private Button action;
    private Button more;
    private String report;
    private LightProbe probe;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.check);
        address = findViewById(R.id.address);
        status = findViewById(R.id.status);
        note = findViewById(R.id.note);
        detail = findViewById(R.id.detail);
        action = findViewById(R.id.action);
        more = findViewById(R.id.more);
        more.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle(R.string.details)
                .setMessage(report)
                .setPositiveButton(android.R.string.ok, null)
                .show());
        address.setText(getPreferences(MODE_PRIVATE).getString("target", ""));
        address.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}

            @Override public void afterTextChanged(Editable s) {
                // A report only belongs to the address that was actually tested.
                status.setText(R.string.ready);
                note.setText(R.string.instructions);
                detail.setVisibility(View.GONE);
                more.setVisibility(View.GONE);
                action.setText(R.string.start);
            }
        });
        action.setOnClickListener(v -> {
            if (probe != null) probe.cancel();
            else startCheck(true);
        });
    }

    private void startCheck(boolean mayAsk) {
        String target = Advertisement.address(address.getText().toString());
        if (target.isEmpty()) {
            address.setError(getString(R.string.invalid));
            address.requestFocus();
            return;
        }
        address.setText(target);
        address.clearFocus();
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(), 0);
        String[] permissions = Build.VERSION.SDK_INT >= 31
                ? new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}
                : new String[]{Build.VERSION.SDK_INT < 29 ? Manifest.permission.ACCESS_COARSE_LOCATION
                        : Manifest.permission.ACCESS_FINE_LOCATION};
        for (String permission : permissions) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
                setup(R.string.permission);
                if (mayAsk) requestPermissions(permissions, 1);
                return;
            }
        }
        if (Build.VERSION.SDK_INT < 31) {
            LocationManager locations = getSystemService(LocationManager.class);
            boolean enabled = Build.VERSION.SDK_INT >= 28
                    ? locations.isLocationEnabled()
                    : locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
                    || locations.isProviderEnabled(LocationManager.GPS_PROVIDER);
            if (!enabled) {
                setup(R.string.location);
                return;
            }
        }
        try {
            BluetoothAdapter adapter = getSystemService(BluetoothManager.class).getAdapter();
            if (adapter == null || !adapter.isEnabled()) {
                setup(R.string.bluetooth);
                return;
            }
            BluetoothLeScanner scanner = adapter.getBluetoothLeScanner();
            if (scanner == null) {
                setup(R.string.unavailable);
                return;
            }
            getPreferences(MODE_PRIVATE).edit().putString("target", target).apply();
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            probe = new LightProbe(this, target, this::show);
            probe.start(scanner);
        } catch (SecurityException e) {
            setup(R.string.permission);
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 1 && !isFinishing() && !isDestroyed()) startCheck(false);
    }

    private void setup(int hint) {
        show(R.string.setup, getString(hint), "", true);
    }

    private void show(int heading, String message, String data, boolean done) {
        if (done) {
            probe = null;
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        address.setEnabled(done);
        if (!status.getText().equals(getString(heading))) status.setText(heading);
        note.setText(message);
        report = data;
        String[] lines = data.split("\n", 5);
        detail.setText(lines.length <= 4 ? data : String.join("\n", lines[0], lines[1], lines[2], lines[3]));
        more.setVisibility(done && lines.length > 4 ? View.VISIBLE : View.GONE);
        detail.setVisibility(data.isEmpty() ? View.GONE : View.VISIBLE);
        action.setText(done ? R.string.again : R.string.stop);
    }

    @Override protected void onStop() {
        if (probe != null) probe.cancel();
        super.onStop();
    }
}
