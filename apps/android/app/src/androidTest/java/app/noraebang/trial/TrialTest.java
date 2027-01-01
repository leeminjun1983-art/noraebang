package app.noraebang.trial;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.SystemClock;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;

import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class TrialTest {
    @Rule public GrantPermissionRule permission = GrantPermissionRule.grant(Manifest.permission.RECORD_AUDIO);

    private MainActivity open(String site) {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        if (site != null) intent.putExtra("site", site);
        return (MainActivity) InstrumentationRegistry.getInstrumentation().startActivitySync(intent);
    }

    private String js(MainActivity app, String code) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> value = new AtomicReference<>("");
        app.runOnUiThread(() -> app.web.evaluateJavascript(code, got -> {
            value.set(got);
            done.countDown();
        }));
        done.await(10, TimeUnit.SECONDS);
        return value.get();
    }

    private void waitFor(MainActivity app, String code, int seconds) throws Exception {
        long until = SystemClock.uptimeMillis() + seconds * 1000L;
        while (SystemClock.uptimeMillis() < until) {
            if ("true".equals(js(app, code))) return;
            SystemClock.sleep(300);
        }
        throw new AssertionError(code + " never came true; page says " + js(app, "JSON.stringify(window.seen ?? document.title)"));
    }

    private void picture(MainActivity app, String name) throws Exception {
        Bitmap shot = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        File folder = app.getExternalFilesDir(null);
        try (FileOutputStream file = new FileOutputStream(new File(folder, name + ".png"))) {
            shot.compress(Bitmap.CompressFormat.PNG, 100, file);
        }
    }

    @Test public void theMicrophoneReachesTheTvWithoutTheBrowser() throws Exception {
        byte[] html;
        try (InputStream file = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("tv.html")) {
            html = file.readAllBytes();
        }
        ServerSocket server = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
        new Thread(() -> {
            try {
                while (true) {
                    Socket socket = server.accept();
                    socket.getInputStream().read(new byte[8192]);
                    socket.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: " + html.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    socket.getOutputStream().write(html);
                    socket.close();
                }
            } catch (java.io.IOException closed) {
                // The test is over.
            }
        }).start();
        String site = "http://localhost:" + server.getLocalPort();
        MainActivity app = open(site);
        // A fresh document, this time with the browser's own connection kept for the TV's end.
        app.runOnUiThread(() -> {
            app.web.evaluateJavascript("0", null);
            app.web.loadUrl(site + "/again");
        });
        waitFor(app, "location.pathname === '/again' && typeof window.go === 'function'", 30);
        assertEquals("the app's connection is in place", "true", js(app, "!/native code/.test(RTCPeerConnection.toString())"));
        js(app, "{ const frame = document.createElement('iframe'); document.body.append(frame); window.BrowserPeer = frame.contentWindow.RTCPeerConnection; } window.go(); 0");
        waitFor(app, "window.seen.state === 'connected'", 30);
        waitFor(app, "window.seen.bytes > 500", 20);
        assertTrue(app.tv.live());
        int ms = app.tv.measure();
        android.util.Log.i("TrialTest", "TRIAL tv " + ms + " ms");
        assertTrue("the tones came back from the TV's end", ms > 0);
        js(app, "window.hangUp(); 0");
        SystemClock.sleep(500);
        assertFalse(app.tv.live());
        server.close();
        app.finish();
    }

    @Test public void theFastMicrophoneOpensAndListens() throws Exception {
        MainActivity app = open("http://localhost:1") /* no page needed */;
        assertTrue(app.local.startBest());
        assertTrue("the emulator plays on its own speaker", app.local.onPhoneSpeaker());
        for (boolean fast : new boolean[] {true, false}) {
            assertTrue(app.local.start(fast));
            // The speaker of this emulator leads back to its microphone (see android.yml).
            int ms = app.local.measure();
            android.util.Log.i("TrialTest", "TRIAL speaker, fast " + fast + ": " + ms + " ms");
            assertTrue("its own tones were heard", ms > 0);
        }
        app.local.stop();
        app.finish();
    }

    @Test public void theKaraokeSiteOpensInTheApp() throws Exception {
        MainActivity app = open(null);
        waitFor(app, "document.readyState === 'complete' && document.body.innerText.length > 100", 90);
        SystemClock.sleep(4_000);
        assertEquals("true", js(app, "!/native code/.test(RTCPeerConnection.toString())"));
        picture(app, "1-site");
        app.runOnUiThread(() -> ((android.view.ViewGroup) ((android.view.ViewGroup) app.web.getParent()).getChildAt(1)).getChildAt(1).performClick());
        SystemClock.sleep(1_000);
        picture(app, "2-panel");
        app.finish();
    }
}
