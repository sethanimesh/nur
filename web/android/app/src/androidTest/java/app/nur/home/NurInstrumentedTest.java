package app.nur.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.security.NetworkSecurityPolicy;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class NurInstrumentedTest {
    @Test
    public void appBundlesTheWebClientAndRoutesTheLoginCallback() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("app.nur.home", app.getPackageName());
        assertFalse(NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted());
        try (InputStream content = app.getAssets().open("public/index.html")) {
            assertFalse(content.read() == -1);
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("app.nur.home://auth"));
        intent.setPackage(app.getPackageName());
        assertNotNull(intent.resolveActivity(app.getPackageManager()));
        assertEquals(MainActivity.class.getName(), intent.resolveActivity(app.getPackageManager()).getClassName());
    }
}
