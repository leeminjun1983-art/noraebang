package app.noraebang.trial;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.SystemClock;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;

import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** The phone's part of tests/android/app-room.spec.ts: the same presses as a person's, in the real site. */
@RunWith(AndroidJUnit4.class)
public class RoomTest {
    @Rule public GrantPermissionRule permission = GrantPermissionRule.grant(Manifest.permission.RECORD_AUDIO);

    private MainActivity app;

    private String js(String code) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> value = new AtomicReference<>("");
        app.runOnUiThread(() -> app.web.evaluateJavascript(code, got -> {
            value.set(got);
            done.countDown();
        }));
        done.await(10, TimeUnit.SECONDS);
        return value.get();
    }

    private void waitFor(String code, int seconds) throws Exception {
        long until = SystemClock.uptimeMillis() + seconds * 1000L;
        while (SystemClock.uptimeMillis() < until) {
            if ("true".equals(js(code))) return;
            SystemClock.sleep(300);
        }
        throw new AssertionError(code + " never came true; page says " + js("location.href + ' ' + document.body.innerText.slice(0, 600)"));
    }

    private static String part(String testId) {
        return "document.querySelector('[data-testid=\"" + testId + "\"]')";
    }

    private void press(String testId) throws Exception {
        waitFor("!!" + part(testId) + " && !" + part(testId) + ".disabled", 40);
        js(part(testId) + ".click(); 0");
    }

    private void picture(String name) throws Exception {
        Bitmap shot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        try (FileOutputStream file = new FileOutputStream(new File(app.getExternalFilesDir(null), name + ".png"))) {
            shot.compress(Bitmap.CompressFormat.PNG, 100, file);
        }
    }

    @Test public void onePressMeasuresBothMicrophones() throws Exception {
        Bundle wanted = InstrumentationRegistry.getArguments();
        String site = wanted.getString("site");
        Intent intent = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(), MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK).putExtra("site", site);
        app = (MainActivity) InstrumentationRegistry.getInstrumentation().startActivitySync(intent);
        app.runOnUiThread(() -> app.web.loadUrl(site + wanted.getString("invite")));
        waitFor("!!" + part("join-name"), 60);
        // React reads a field through its own setter.
        js("{ const field = " + part("join-name") + "; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'App'); field.dispatchEvent(new Event('input', { bubbles: true })); } 0");
        press("join-submit");
        press("open-mic");
        press("mic-on");
        press("mic-confirm-start");
        waitFor(part("mic-panel") + "?.dataset.status === 'connected'", 40);
        SystemClock.sleep(6_000); // the TV's end counts what arrives meanwhile
        for (String gone : new String[] {"mic-sound-open", "mic-sound-now", "mic-test", "mic-sound-live", "mic-hold", "mic-sound-hold", "score-card"}) {
            assertEquals(gone + " cannot work in the app", "false", js("[..." + "document.querySelectorAll('[data-testid=\"" + gone + "\"]')].some((one) => one.checkVisibility())"));
        }
        press("mic-measure");
        AtomicReference<String> text = new AtomicReference<>("");
        long until = SystemClock.uptimeMillis() + 75_000;
        while (!text.get().contains("일반 마이크") && SystemClock.uptimeMillis() < until) {
            SystemClock.sleep(500);
            app.runOnUiThread(() -> text.set(app.result.getText().toString()));
        }
        picture("room");
        assertTrue("both microphones were measured: " + text.get(), text.get().contains("빠른 마이크") && text.get().contains("일반 마이크"));
        app.finish();
    }
}
