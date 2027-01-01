package app.noraebang.trial;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.SeekBar;
import android.widget.TextView;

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
            java.io.ByteArrayOutputStream all = new java.io.ByteArrayOutputStream();
            for (int next = file.read(); next >= 0; next = file.read()) all.write(next);
            html = all.toByteArray();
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
        // On the TV nothing about a car is left to press.
        View toggle = ((ViewGroup) ((ViewGroup) app.web.getParent()).getChildAt(1)).getChildAt(1);
        toggle.post(toggle::performClick);
        SystemClock.sleep(1_500);
        assertFalse(app.car.isShown());
        assertTrue(app.measure.isShown());
        StringBuilder wrong = new StringBuilder();
        check((ViewGroup) app.web.getParent(), app.getWindow().getDecorView().getHeight(), app.getResources().getDisplayMetrics().density, wrong);
        assertEquals("", wrong.toString());
        picture(app, "panel-tv");
        // Both microphones are tried; an emulator hears nothing, and the one that was on stays on.
        TvMic.Heard heard = app.tv.measureWays();
        assertEquals("[fast, plain]", heard.ways.keySet().toString());
        android.util.Log.i("TrialTest", "TRIAL microphones: " + heard.note);
        if (heard.ms < 0) assertEquals("fast", heard.kept);
        assertTrue("the fast microphone ran: " + heard.note, heard.note.matches("fast \\[mic [012] missed \\d+ late .*] plain \\[mic plain late .*].*"));
        assertEquals("direct", app.tv.ask("direct", true));
        js(app, "window.seen.pieces = 0; 0");
        SystemClock.sleep(3_000);
        int pieces = Integer.parseInt(js(app, "window.seen.pieces"));
        android.util.Log.i("TrialTest", "TRIAL pieces in 3 s: " + pieces + ", wrong " + js(app, "window.seen.wrong"));
        assertTrue("sound pieces arrive: " + pieces, pieces > 200);
        assertEquals("\"\"", js(app, "window.seen.error"));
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
            // Whether the tones come back depends on the sound of the machine the emulator runs on; the
            // log says what was heard ("TRIAL"). Here: that all tones were played and it came to an end.
            long from = SystemClock.uptimeMillis();
            app.local.measure();
            double track = Tones.track(LocalMic.nativeRate()).length * 1000.0 / LocalMic.nativeRate();
            assertTrue("the tones were played to the end", SystemClock.uptimeMillis() - from < track + 3_000);
        }
        app.local.stop();
        app.finish();
    }

    /** On a phone-sized screen: everything in the panel is on the screen, large enough to press and not cut off. */
    @Test public void thePanelFitsThePhone() throws Exception {
        MainActivity app = open("http://localhost:1");
        ViewGroup root = (ViewGroup) app.web.getParent();
        ((ViewGroup) root.getChildAt(1)).getChildAt(1).post(((ViewGroup) root.getChildAt(1)).getChildAt(1)::performClick);
        SystemClock.sleep(1_500);
        assertTrue(app.car.isShown());
        assertFalse("nothing to measure yet", app.measure.isShown());
        picture(app, "panel-off");
        app.car.post(app.car::performClick);
        SystemClock.sleep(1_500);
        assertTrue(app.measure.isShown());
        float density = app.getResources().getDisplayMetrics().density;
        StringBuilder wrong = new StringBuilder();
        app.runOnUiThread(() -> {
            app.result.setText("빠른 방식 · 블루투스 (MY CAR AUDIO 1234): 1100ms\n일반 방식 · 블루투스 (MY CAR AUDIO 1234): 1100ms\n입에서 스피커까지 걸린 시간입니다.");
        });
        SystemClock.sleep(500);
        check(root, app.getWindow().getDecorView().getHeight(), density, wrong);
        android.util.Log.i("TrialTest", "TRIAL panel: web " + Math.round(app.web.getHeight() / density) + "dp of " + Math.round(root.getHeight() / density) + "dp");
        assertEquals("", wrong.toString());
        assertTrue("the karaoke page keeps room", app.web.getHeight() > root.getHeight() * 0.4);
        picture(app, "panel");
        app.finish();
    }

    private void check(View view, int bottom, float density, StringBuilder wrong) {
        if (view instanceof WebView || view.getVisibility() != View.VISIBLE) return;
        int[] at = new int[2];
        view.getLocationOnScreen(at);
        String name = view instanceof TextView ? ((TextView) view).getText().toString() : view.getClass().getSimpleName();
        if (at[0] < 0 || at[0] + view.getWidth() > view.getRootView().getWidth() || at[1] + view.getHeight() > bottom) wrong.append(name).append(" is off the screen; ");
        if (view instanceof Button && view.getHeight() < 47.5f * density) wrong.append(name).append(" is too small; ");
        if (view instanceof TextView && ((TextView) view).getLayout() != null) {
            TextView text = (TextView) view;
            if (text.getLayout().getHeight() + text.getPaddingTop() + text.getPaddingBottom() > text.getHeight() && !(view instanceof Button)) wrong.append(name).append(" is cut off; ");
            if (view instanceof Button && text.getLineCount() > 1) wrong.append(name).append(" breaks; ");
        }
        if (view instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) check(((ViewGroup) view).getChildAt(i), bottom, density, wrong);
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
