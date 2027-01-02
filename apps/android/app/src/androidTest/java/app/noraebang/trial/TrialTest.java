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
        // An emulator hears nothing; here that the tones are played to the end and nothing is made up.
        assertEquals(-1, app.tv.measure());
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
        assertTrue(app.local.startBest(null));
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
        SystemClock.sleep(2_500);
        assertTrue(app.measure.isShown());
        // The echo of the car is chosen in a list and kept.
        app.echo.post(app.echo::performClick);
        SystemClock.sleep(1_000);
        picture(app, "echo-list");
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
        SystemClock.sleep(500);
        float density = app.getResources().getDisplayMetrics().density;
        StringBuilder wrong = new StringBuilder();
        app.runOnUiThread(() -> {
            app.result.setText("안드로이드 오토 기본 길: 1100ms\n안드로이드 오토 안내 음성 길: 1100ms (노래가 안 들려 제외)\n안드로이드 오토 알림음 길: 차로 나가지 않음\n블루투스로 바로: 1100ms (노래가 안 들려 제외)\n블루투스 통화용 길: 1100ms (차 마이크라 제외)\n가장 빠른 \"안드로이드 오토 안내 음성 길\"로 켰습니다.");
        });
        SystemClock.sleep(500);
        check(root, app.getWindow().getDecorView().getHeight(), density, wrong);
        android.util.Log.i("TrialTest", "TRIAL panel: web " + Math.round(app.web.getHeight() / density) + "dp of " + Math.round(root.getHeight() / density) + "dp");
        assertEquals("", wrong.toString());
        assertTrue("the karaoke page keeps room", app.web.getHeight() > root.getHeight() * 0.4);
        picture(app, "panel");
        app.finish();
    }

    /** What Android Auto does to the sound of a phone: one kind of it is taken away and played late. */
    private final class FakeCar {
        final Object policy;
        final java.util.Map<Integer, android.media.AudioRecord> taken = new java.util.HashMap<>();
        final java.util.Map<Integer, java.io.ByteArrayOutputStream> played = new java.util.concurrent.ConcurrentHashMap<>();
        volatile boolean open = true;

        FakeCar(Context context, int... usages) throws Exception {
            String at = "android.media.audiopolicy.";
            Object builder = Class.forName(at + "AudioPolicy$Builder").getConstructor(Context.class).newInstance(context);
            builder.getClass().getMethod("setLooper", android.os.Looper.class).invoke(builder, android.os.Looper.getMainLooper());
            java.util.Map<Integer, Object> mixes = new java.util.HashMap<>();
            for (int usage : usages) {
                Object rule = Class.forName(at + "AudioMixingRule$Builder").getConstructor().newInstance();
                rule.getClass().getMethod("addRule", android.media.AudioAttributes.class, int.class).invoke(rule, new android.media.AudioAttributes.Builder().setUsage(usage).build(), 1 /* RULE_MATCH_ATTRIBUTE_USAGE */);
                Object mix = Class.forName(at + "AudioMix$Builder").getConstructor(Class.forName(at + "AudioMixingRule")).newInstance(rule.getClass().getMethod("build").invoke(rule));
                mix.getClass().getMethod("setFormat", android.media.AudioFormat.class).invoke(mix, new android.media.AudioFormat.Builder().setSampleRate(48_000).setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT).setChannelMask(android.media.AudioFormat.CHANNEL_OUT_STEREO).build());
                mix.getClass().getMethod("setRouteFlags", int.class).invoke(mix, 2 /* ROUTE_FLAG_LOOP_BACK */);
                Object built = mix.getClass().getMethod("build").invoke(mix);
                builder.getClass().getMethod("addMix", built.getClass()).invoke(builder, built);
                mixes.put(usage, built);
            }
            policy = builder.getClass().getMethod("build").invoke(builder);
            android.media.AudioManager audio = context.getSystemService(android.media.AudioManager.class);
            assertEquals("the pretended Android Auto is in place", 0, audio.getClass().getMethod("registerAudioPolicy", policy.getClass()).invoke(audio, policy));
            for (int usage : usages) {
                android.media.AudioRecord record = (android.media.AudioRecord) policy.getClass().getMethod("createAudioRecordSink", mixes.get(usage).getClass()).invoke(policy, mixes.get(usage));
                taken.put(usage, record);
                played.put(usage, new java.io.ByteArrayOutputStream());
                record.startRecording();
                new Thread(() -> {
                    byte[] part = new byte[1920];
                    while (open) {
                        int got = record.read(part, 0, part.length);
                        if (got > 0) synchronized (FakeCar.this) { played.get(usage).write(part, 0, got); }
                        else SystemClock.sleep(5);
                    }
                }).start();
            }
        }

        synchronized void forget() {
            for (java.io.ByteArrayOutputStream sound : played.values()) sound.reset();
        }

        /** What this kind of sound was since forget(), as one channel, `late` ms later. */
        synchronized float[] heard(int usage, int late, int length) {
            float[] heard = new float[length];
            java.io.ByteArrayOutputStream kept = played.get(usage);
            if (kept == null) return heard;
            java.nio.ShortBuffer sound = java.nio.ByteBuffer.wrap(kept.toByteArray()).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer();
            for (int i = 0, from = late * 48; i * 2 < sound.limit() && from + i < length; i++) heard[from + i] = sound.get(i * 2) / 32768f;
            return heard;
        }

        void close(Context context) throws Exception {
            open = false;
            SystemClock.sleep(100);
            for (android.media.AudioRecord record : taken.values()) record.release();
            android.media.AudioManager audio = context.getSystemService(android.media.AudioManager.class);
            audio.getClass().getMethod("unregisterAudioPolicyAsync", policy.getClass()).invoke(audio, policy);
        }
    }

    private String resultOf(MainActivity app) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> text = new AtomicReference<>("");
        app.runOnUiThread(() -> {
            text.set(app.result.getText().toString());
            done.countDown();
        });
        done.await(5, TimeUnit.SECONDS);
        return text.get();
    }

    private String waitForResult(MainActivity app, int seconds) throws Exception {
        long until = SystemClock.uptimeMillis() + seconds * 1000L;
        while (app.recorded == null && SystemClock.uptimeMillis() < until) SystemClock.sleep(300);
        long shown = SystemClock.uptimeMillis() + 15_000;
        while (!resultOf(app).contains("켰습니다") && SystemClock.uptimeMillis() < shown) SystemClock.sleep(300);
        android.util.Log.i("TrialTest", "TRIAL car: " + app.recorded + " | " + resultOf(app).replace('\n', '/'));
        return app.recorded + "";
    }

    /**
     * One press in a car with Android Auto, whose music comes 600 ms late, whose voice 250 ms late and whose
     * telephone line 60 ms late. First this car stops the song during a call, then it does not.
     */
    @Test public void theFastestWayToTheCarIsFoundByOnePress() throws Exception {
        android.app.UiAutomation shell = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        shell.adoptShellPermissionIdentity("android.permission.MODIFY_AUDIO_ROUTING", "android.permission.CAPTURE_AUDIO_OUTPUT", Manifest.permission.RECORD_AUDIO);
        MainActivity app = open("http://localhost:1");
        android.media.AudioManager audio = app.getSystemService(android.media.AudioManager.class);
        app.getPreferences(Context.MODE_PRIVATE).edit().clear().commit();
        FakeCar car = new FakeCar(app, 1, 12, 2);
        boolean[] songInCall = {false};
        app.local.callType = android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
        app.local.ears = new LocalMic.Ears() {
            private LocalMic.Way way;
            private boolean song;
            @Override public void listen(LocalMic played, boolean songNow) {
                way = played.way();
                song = songNow;
                car.forget();
            }
            @Override public float[] heard(int rate) {
                assertEquals(48_000, rate);
                int length = Tones.track(rate).length;
                if (song) return way == LocalMic.Way.CALL && !songInCall[0] ? new float[length] : car.heard(1, 600, length);
                return car.heard(way.usage, way == LocalMic.Way.MEDIA ? 600 : way == LocalMic.Way.CALL ? 60 : 250, length);
            }
        };
        ((ViewGroup) ((ViewGroup) app.web.getParent()).getChildAt(1)).getChildAt(1).post(((ViewGroup) ((ViewGroup) app.web.getParent()).getChildAt(1)).getChildAt(1)::performClick);
        SystemClock.sleep(500);
        app.car.post(app.car::performClick);
        SystemClock.sleep(4_000);
        assertTrue(resultOf(app), resultOf(app).contains("듣고 있습니다"));
        picture(app, "car-listening");
        String first = waitForResult(app, 90);
        picture(app, "car-found");
        StringBuilder wrong = new StringBuilder();
        check((ViewGroup) app.web.getParent(), app.getWindow().getDecorView().getHeight(), app.getResources().getDisplayMetrics().density, wrong);
        assertEquals("", wrong.toString());
        assertTrue(resultOf(app), resultOf(app).contains("가장 빠른 \"안드로이드 오토 안내 음성 길\"로 켰습니다."));
        assertTrue("the emulator has no Bluetooth: " + resultOf(app), resultOf(app).contains("블루투스로 바로: 연결 안 됨"));
        assertTrue("signals are not taken, so they stay on the phone: " + resultOf(app), resultOf(app).contains("알림음 길: 차로 나가지 않음"));
        assertTrue("the song is not heard in a call: " + resultOf(app), resultOf(app).contains("노래가 안 들려 제외"));
        java.util.regex.Matcher ms = java.util.regex.Pattern.compile("media (\\d+) ms \\[projection\\], guidance (\\d+) ms \\[projection\\].*call (\\d+) ms.*song beside call not heard, song beside guidance \\d+ ms, kept guidance").matcher(first);
        assertTrue(first, ms.find());
        assertTrue(first, Integer.parseInt(ms.group(1)) - Integer.parseInt(ms.group(2)) > 200 && Integer.parseInt(ms.group(2)) - Integer.parseInt(ms.group(3)) > 100);
        // The voice itself goes the way that was found, and the next press starts there at once.
        assertEquals(LocalMic.Way.GUIDANCE, app.local.way());
        assertTrue(app.local.projected());
        assertEquals("the call is over", android.media.AudioManager.MODE_NORMAL, audio.getMode());
        app.recorded = null;
        app.car.post(app.car::performClick);
        SystemClock.sleep(1_500);
        app.car.post(app.car::performClick);
        SystemClock.sleep(4_000);
        assertEquals(LocalMic.Way.GUIDANCE, app.local.way());
        assertTrue("not looked for again", app.recorded == null && !resultOf(app).contains("듣고 있습니다"));
        // A car that plays the song during a call.
        songInCall[0] = true;
        app.measure.post(app.measure::performClick);
        String second = waitForResult(app, 90);
        assertTrue(second, second.contains("kept call"));
        SystemClock.sleep(1_000);
        assertEquals(LocalMic.Way.CALL, app.local.way());
        assertEquals(android.media.AudioManager.MODE_IN_COMMUNICATION, audio.getMode());
        picture(app, "car-call");
        // Off: the phone is as it was before.
        app.car.post(app.car::performClick);
        SystemClock.sleep(1_500);
        assertEquals(android.media.AudioManager.MODE_NORMAL, audio.getMode());
        // The page in a room asks for the voice (D-262): the way that is known is used at once.
        askFromPage(app, "{\"op\":\"bluetooth\",\"id\":7}", "{\"id\":7,\"value\":true,\"error\":null}");
        assertEquals(LocalMic.Way.CALL, app.local.way());
        picture(app, "room-bluetooth");
        // Switched off with the app's button: the page is told, so that the TV sounds again.
        app.told = "";
        app.car.post(app.car::performClick);
        SystemClock.sleep(1_500);
        assertEquals("{\"event\":\"bluetooth\",\"value\":false}", app.told);
        assertTrue(!app.local.running());
        // Without Android Auto the same press uses the ordinary way again.
        car.close(app);
        SystemClock.sleep(1_500);
        askFromPage(app, "{\"op\":\"bluetooth\",\"id\":8}", "{\"id\":8,\"value\":true,\"error\":\"not-connected\"}");
        SystemClock.sleep(1_500);
        assertTrue("the microphone does not stay open", !app.local.running());
        app.car.post(app.car::performClick);
        SystemClock.sleep(3_000);
        assertEquals(LocalMic.Way.MEDIA, app.local.way());
        assertTrue(app.local.onPhoneSpeaker());
        shell.dropShellPermissionIdentity();
        app.finish();
    }

    private static void askFromPage(MainActivity app, String question, String answer) {
        app.told = "";
        app.runOnUiThread(() -> app.fromPage(question));
        long until = SystemClock.uptimeMillis() + 15_000;
        while (app.told.isEmpty() && SystemClock.uptimeMillis() < until) SystemClock.sleep(100);
        assertEquals(answer, app.told);
    }

    /** The echo for the car is written twice, for the sound of the TV and of the car: both sound the same. */
    @Test public void theEchoInTheCarIsTheEchoOnTheTv() {
        for (int rate : new int[] {48_000, 16_000}) {
            float[] sung = new float[rate * 2];
            for (int i = 0; i < rate; i++) sung[i] = (float) (0.5 * Math.sin(i * 2 * Math.PI * 220 / rate) * Math.sin(i * 0.0007));
            for (String echo : new String[] {"off", "weak", "medium", "strong", "hall", "hallLoud"}) {
                for (String tone : new String[] {"original", "high", "giant", "robot"}) {
                    Effects effects = new Effects(rate);
                    effects.set(echo, tone);
                    float[] car = LocalMic.nativeThrough(sung, rate, Effects.numberOf(echo), Effects.ratioOf(tone), tone.equals("robot"));
                    float most = 0;
                    for (int i = 0; i < sung.length; i++) most = Math.max(most, Math.abs(car[i] - effects.next(sung[i])));
                    assertTrue(echo + " " + tone + " at " + rate + " differs by " + most, most < 0.002f);
                }
            }
        }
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
