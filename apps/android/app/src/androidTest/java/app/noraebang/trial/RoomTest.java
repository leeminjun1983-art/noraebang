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

    private void choose(String testId, String value, String wanted) throws Exception {
        js(part(testId) + ".querySelector('[data-value=\"" + value + "\"]').click(); 0");
        long until = SystemClock.uptimeMillis() + 5_000;
        while (!wanted.equals(app.tv.chosen) && SystemClock.uptimeMillis() < until) SystemClock.sleep(100);
        assertEquals(wanted, app.tv.chosen);
    }

    private void picture(String name) throws Exception {
        Bitmap shot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        try (FileOutputStream file = new FileOutputStream(new File(app.getExternalFilesDir(null), name + ".png"))) {
            shot.compress(Bitmap.CompressFormat.PNG, 100, file);
        }
    }

    @Test public void anEchoIsChosenSungAndMeasured() throws Exception {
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
        // Over Bluetooth (D-262): the emulator has none, and the page says so.
        press("phone-song-start");
        waitFor(part("phone-song") + "?.dataset.error === 'not-connected'", 40);
        picture("room-no-bluetooth");
        press("open-mic");
        press("mic-on");
        press("mic-confirm-start");
        waitFor(part("mic-panel") + "?.dataset.status === 'connected'", 40);
        SystemClock.sleep(6_000); // the TV's end counts what arrives meanwhile
        // Every strength of the echo and every tone that the page offers reaches the voice.
        press("mic-sound-open");
        waitFor("!!" + part("mic-echo"), 10);
        for (String echo : new String[] {"weak", "medium", "strong", "hallLoud", "hall", "off"}) choose("mic-echo", echo, echo + " original");
        for (String tone : new String[] {"high", "low", "child", "giant", "robot", "original"}) choose("mic-tone", tone, "off " + tone);
        // A short voice in every setting; the TV's end hears how long each of them rings.
        float[] voice = new float[48_000 / 3];
        for (int i = 0; i < voice.length; i++) voice[i] = (float) (0.3 * Math.sin(i * 2 * Math.PI * 220 / 48_000));
        for (String echo : new String[] {"off", "weak", "medium", "strong", "hall", "hallLoud", "off"}) {
            js(part("mic-echo") + ".querySelector('[data-value=\"" + echo + "\"]').click(); 0");
            SystemClock.sleep(1_500);
            app.tv.singInstead(voice);
            SystemClock.sleep(3_500);
        }
        choose("mic-echo", "strong", "strong original");
        for (String gone : new String[] {"mic-test", "mic-sound-live", "mic-sound-hold", "score-card"}) {
            assertEquals(gone + " cannot work in the app", "false", js("[..." + "document.querySelectorAll('[data-testid=\"" + gone + "\"]')].some((one) => one.checkVisibility())"));
        }
        picture("room-sound");
        js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.querySelector('dialog[open]')?.close(); 0");
        SystemClock.sleep(1_000);
        press("mic-measure");
        AtomicReference<String> text = new AtomicReference<>("");
        long until = SystemClock.uptimeMillis() + 75_000;
        while ((text.get().isEmpty() || text.get().contains("듣고 있습니다")) && SystemClock.uptimeMillis() < until) {
            SystemClock.sleep(500);
            app.runOnUiThread(() -> text.set(app.result.getText().toString()));
        }
        picture("room");
        assertTrue("it came to an end: " + text.get(), text.get().contains("들리지 않았습니다"));
        app.finish();
    }
}
