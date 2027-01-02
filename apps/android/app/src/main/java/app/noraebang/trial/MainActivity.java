package app.noraebang.trial;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The karaoke web site on top, the app's own microphone below it. The two run beside each other. */
public class MainActivity extends Activity implements TvMic.Events {
    static final String SITE = "https://noraebang.onrender.com";
    private static final int ASK_PAGE_MIC = 1, ASK_CAR = 2, ASK_MEASURE = 3, ASK_CAMERA = 4, ASK_ROOM = 5;
    private static final int ACCENT = Color.rgb(124, 58, 237), SURFACE = Color.rgb(20, 18, 27), RAISED = Color.rgb(42, 38, 56), SOFT = Color.rgb(196, 190, 212);

    private final Handler main = new Handler(Looper.getMainLooper());
    WebView web;
    LocalMic local;
    TvMic tv;
    private JavaScriptReplyProxy page;
    private JSONObject askedByPage;
    private PermissionRequest cameraAsked;

    private TextView status, guide;
    TextView result;
    private LinearLayout details, volume;
    private Button toggle;
    Button car, measure;
    private ProgressBar meter;
    private volatile boolean carOn;
    private boolean measuring;
    /** What was last sent to the operator's list. */
    String recorded;

    /** The address of the site; the automatic tests put their own page here. */
    String site() {
        String given = getIntent().getStringExtra("site");
        return given != null && (given.startsWith("http://localhost:") || given.startsWith("http://127.0.0.1:")) && (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0 ? given : SITE;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        local = new LocalMic(this);
        tv = new TvMic(this, this);
        setContentView(build());
        openSite();
        main.post(this::tick);
    }

    // ---- The karaoke page --------------------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    private void openSite() {
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        String origin = site();
        Set<String> only = Collections.singleton(origin);
        // Offered to the karaoke site alone, never to YouTube's frame or any other page.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(web, "NoraebangNative", only, (view, message, from, mainFrame, reply) -> {
                if (!mainFrame || message.getData() == null) return;
                page = reply;
                fromPage(message.getData());
            });
            WebViewCompat.addDocumentStartJavaScript(web, asset("mic-shim.js"), only);
        } else {
            result.setText("이 휴대폰의 웹 화면(Android System WebView)이 오래되어 TV로는 빠른 마이크를 쓸 수 없습니다. Play 스토어에서 업데이트해 주세요.");
        }
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame() || sameSite(request.getUrl(), origin)) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (ActivityNotFoundException nothingOpensIt) {
                    // Stay on the page.
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                // A page that is left behind cannot switch its microphone off any more.
                tv.close();
                if (inRoom) stopCar();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean camera = request.getResources().length == 1 && request.getResources()[0].equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                if (!camera || !sameSite(request.getOrigin(), origin)) {
                    request.deny();
                } else if (allowed(Manifest.permission.CAMERA)) {
                    request.grant(request.getResources());
                } else {
                    cameraAsked = request;
                    requestPermissions(new String[] {Manifest.permission.CAMERA}, ASK_CAMERA);
                }
            }
        });
        web.loadUrl(origin.equals(SITE) ? SITE + "/ko/" : origin + "/");
    }

    private static boolean sameSite(Uri uri, String origin) {
        Uri mine = Uri.parse(origin);
        return mine.getScheme().equals(uri.getScheme()) && mine.getHost().equals(uri.getHost()) && mine.getPort() == uri.getPort();
    }

    private String asset(String name) {
        try (InputStream file = getAssets().open(name)) {
            // Not readAllBytes(): Android 12 and older do not have it.
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] part = new byte[8192];
            for (int read = file.read(part); read > 0; read = file.read(part)) all.write(part, 0, read);
            return new String(all.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException missing) {
            throw new IllegalStateException(missing);
        }
    }

    /** The last message to the page, for the automatic tests. */
    volatile String told = "";

    void fromPage(String data) {
        try {
            JSONObject message = new JSONObject(data);
            String op = message.getString("op");
            if (op.equals("permission")) {
                askedByPage = message;
                if (allowed(Manifest.permission.RECORD_AUDIO)) answerPage(true);
                else requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, ASK_PAGE_MIC);
                return;
            }
            if (op.equals("measure")) {
                // The page's own button: the page hears nothing here, so the app measures instead.
                details.setVisibility(View.VISIBLE);
                measure();
                return;
            }
            if (op.equals("bluetooth")) {
                roomAsked = message;
                if (allowed(Manifest.permission.RECORD_AUDIO)) singInRoom();
                else requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, ASK_ROOM);
                return;
            }
            if (op.equals("bluetooth-off")) {
                inRoom = false; // the page knows
                stopCar();
                return;
            }
            // One microphone, one way at a time.
            if (op.equals("create")) stopCar();
            if (op.equals("sound")) {
                siteEcho = message.optString("echo", "off");
                tone = message.optString("tone", "original");
                soundToCar();
            }
            tv.handle(op, message);
        } catch (JSONException malformed) {
            // Not a message of mic-shim.js.
        }
    }

    private void answerPage(boolean granted) {
        JSONObject asked = askedByPage;
        askedByPage = null;
        answer(asked, granted ? null : "denied");
    }

    private void answer(JSONObject asked, String error) {
        if (asked == null) return;
        try {
            send(new JSONObject().put("id", asked.getInt("id")).put("value", true).put("error", error == null ? JSONObject.NULL : error));
        } catch (JSONException malformed) {
            // Nobody to answer.
        }
    }

    @SuppressLint("RequiresFeature") // `page` exists only when the feature does.
    @Override
    public void send(JSONObject message) {
        told = message.toString();
        if (page != null) page.postMessage(message.toString());
    }

    @Override
    public void stateChanged(boolean live) {
        show();
    }

    // ---- Over Bluetooth in a room (D-262): the page plays the song, this the voice -------------------

    /** The page's question, until the microphone is on. */
    private JSONObject roomAsked;
    private volatile boolean inRoom;

    private void singInRoom() {
        inRoom = true;
        if (starting || measuring) stopRoom("microphone");
        else if (carOn) roomReady();
        else startCar(true);
    }

    private void roomReady() {
        JSONObject asked = roomAsked;
        roomAsked = null;
        answer(asked, null);
    }

    /** Ends it, and tells the page why it did not begin or that it is over. */
    private void stopRoom(String why) {
        JSONObject asked = roomAsked;
        roomAsked = null;
        boolean was = inRoom;
        inRoom = false;
        if (asked != null) answer(asked, why);
        else if (was) {
            try {
                send(new JSONObject().put("event", "bluetooth").put("value", false));
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
    }

    // ---- The microphone to the car -----------------------------------------------------------------

    private boolean allowed(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (code == ASK_PAGE_MIC) answerPage(granted);
        else if (code == ASK_ROOM) {
            if (granted) singInRoom();
            else stopRoom("denied");
        }
        else if (code == ASK_CAMERA && cameraAsked != null) {
            if (granted) cameraAsked.grant(cameraAsked.getResources());
            else cameraAsked.deny();
            cameraAsked = null;
        } else if (!granted) result.setText("마이크 권한이 있어야 합니다. 휴대폰 설정 > 앱 > 노래방 시험판 > 권한에서 마이크를 켜 주세요.");
        else if (code == ASK_CAR) sing();
        else if (code == ASK_MEASURE) measure();
    }

    /** The button: in a car the fastest way is looked for once, by itself, and then kept. */
    private void sing() {
        startCar(true);
    }

    /** Kept apart: with and without Android Auto the same car takes the sound differently. */
    private String placeOf() {
        return local.projected() ? "projected way" : "bluetooth way";
    }

    private LocalMic.Way keptFor(String place) {
        String kept = getPreferences(MODE_PRIVATE).getString(place, null);
        for (LocalMic.Way way : LocalMic.Way.values()) if (way.name().equals(kept)) return way;
        return null;
    }

    /** Opening a way takes up to some seconds, so it is done beside the screen. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private int turn;
    private boolean starting;

    private void startCar(boolean look) {
        if (starting) return;
        int mine = ++turn;
        starting = true;
        show();
        worker.execute(() -> {
            boolean on = local.start(true);
            LocalMic.Way kept = on && (local.projected() || local.bluetooth()) ? keptFor(placeOf()) : LocalMic.Way.MEDIA;
            if (!on || local.onPhoneSpeaker() || kept != null && kept != LocalMic.Way.MEDIA) on = local.startBest(kept);
            boolean started = on, unknown = kept == null;
            main.post(() -> {
                if (mine != turn) return;
                starting = false;
                carOn = started;
                if (!started) result.setText("마이크를 열지 못했습니다. 다른 앱이 마이크를 쓰고 있으면 닫고 다시 눌러 주세요.");
                show();
                if (inRoom && (!started || local.onPhoneSpeaker())) {
                    stopRoom(started ? "not-connected" : "microphone");
                    stopCar();
                } else if (started && look && unknown) measure();
                else if (inRoom) roomReady();
            });
        });
    }

    private void stopCar() {
        turn++;
        starting = false;
        stopRoom("microphone");
        boolean was = carOn;
        carOn = false;
        if (was) LocalMic.nativeGain(0f);
        if (!measuring) worker.execute(local::stop);
        show();
    }

    // ---- Hearing the delay -------------------------------------------------------------------------

    void measure() {
        if (measuring || starting) return;
        boolean toTv = tv.live();
        boolean choose = !toTv && (local.projected() || local.bluetooth() || local.way() != LocalMic.Way.MEDIA);
        measuring = true;
        result.setText(choose ? (inRoom ? "블루투스 스피커" : "차") + "에서 나는 소리를 듣고 있습니다. 가장 빠른 길을 찾느라 " + (inRoom ? "20초" : "1분") + "쯤 걸립니다. 노래를 멈추고 조용히 기다려 주세요." : toTv ? "TV에서 나는 소리를 듣고 있습니다. 10초쯤 걸립니다. 노래를 멈추고 조용히 기다려 주세요." : "스피커에서 나는 소리를 듣고 있습니다. 두 가지 방식을 재느라 20초쯤 걸립니다. 조용히 기다려 주세요.");
        show();
        worker.execute(() -> {
            String text = toTv ? measureTv() : choose ? measureWays() : measureLocal();
            main.post(() -> {
                measuring = false;
                result.setText(text);
                if (carOn) local.setMuted(false);
                else worker.execute(local::stop);
                if (inRoom && carOn) roomReady();
                show();
            });
        });
    }

    private String measureTv() {
        int ms = tv.measure();
        record("App microphone: " + (ms < 0 ? "not heard" : ms + " ms") + ", tv " + tv.playsBy());
        return ms < 0 ? "TV 소리가 들리지 않았습니다. 노래를 멈추고 TV 소리를 키운 뒤 다시 눌러 주세요." : "TV: " + ms + "ms\n입에서 TV 스피커까지 걸린 시간입니다.";
    }

    /** For the operator's list: ways and milliseconds only. */
    private void record(String record) {
        recorded = record;
        main.post(() -> {
            try {
                send(new JSONObject().put("event", "heard").put("value", record));
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        });
    }

    private static String nameOf(LocalMic.Way way, boolean projected) {
        switch (way) {
            case GUIDANCE: return "안드로이드 오토 안내 음성 길";
            case SIGNAL: return "안드로이드 오토 알림음 길";
            case BLUETOOTH: return "블루투스로 바로";
            case GAME: return "블루투스 빠른 길";
            case CALL: return "블루투스 통화용 길";
            default: return projected ? "안드로이드 오토 기본 길" : "블루투스 기본 길";
        }
    }

    /** Every way to the car is played and heard. The fastest one beside which the song is still heard is kept. */
    private String measureWays() {
        boolean known = local.start(true);
        boolean projected = known && local.projected(), lowEnergy = known && local.lowEnergy();
        String place = placeOf();
        List<LocalMic.Way> ways = new ArrayList<>(projected
                ? Arrays.asList(LocalMic.Way.MEDIA, LocalMic.Way.GUIDANCE, LocalMic.Way.SIGNAL, LocalMic.Way.BLUETOOTH, LocalMic.Way.CALL)
                : lowEnergy ? Arrays.asList(LocalMic.Way.MEDIA, LocalMic.Way.GAME, LocalMic.Way.CALL) : Arrays.asList(LocalMic.Way.MEDIA, LocalMic.Way.CALL));
        Map<LocalMic.Way, Integer> heard = new EnumMap<>(LocalMic.Way.class);
        Map<LocalMic.Way, String> said = new EnumMap<>(LocalMic.Way.class);
        StringBuilder record = new StringBuilder("Car microphone: ");
        for (LocalMic.Way way : ways) {
            if (!carOn) return ""; // left in the middle
            int ms = -1;
            String kind = "not connected";
            boolean reaches = local.start(way, true), near = true;
            if (reaches) {
                kind = local.outputKind();
                near = local.ownMicrophone();
                reaches = !local.onPhoneSpeaker();
                if (reaches) ms = local.measure();
            }
            if (ms >= 0 && near) heard.put(way, ms);
            said.put(way, ms >= 0 ? ms + "ms" + (near ? "" : " (차 마이크라 제외)") : reaches ? "안 들림" : way == LocalMic.Way.BLUETOOTH || way == LocalMic.Way.CALL ? "연결 안 됨" : "차로 나가지 않음");
            record.append(tokenOf(way)).append(' ').append(ms >= 0 ? ms + " ms" : reaches ? "not heard" : "not there").append(" [").append(kind).append(near ? "" : ", car's own mic").append("], ");
        }
        LocalMic.Way best = null;
        while (best == null && !heard.isEmpty() && carOn) {
            for (LocalMic.Way way : ways) {
                // Clearly faster, not by chance: the first ways are the ordinary ones.
                if (heard.containsKey(way) && (best == null || heard.get(way) < heard.get(best) - 40)) best = way;
            }
            if (best == LocalMic.Way.MEDIA) break; // the way of the song itself
            int song = local.start(best, true) ? local.measureSong() : -1;
            record.append("song beside ").append(tokenOf(best)).append(song < 0 ? " not heard, " : " " + song + " ms, ");
            if (song >= 0) break;
            said.put(best, heard.get(best) + "ms (노래가 안 들려 제외)");
            heard.remove(best);
            best = null;
        }
        if (!carOn) return "";
        record(record.append("kept ").append(best == null ? "nothing" : tokenOf(best)).append(", android ").append(android.os.Build.VERSION.RELEASE).toString());
        if (best != null) getPreferences(MODE_PRIVATE).edit().putString(place, best.name()).apply();
        LocalMic.Way start = best == null ? LocalMic.Way.MEDIA : best;
        if (!local.start(start, true)) local.startBest(null);
        StringBuilder text = new StringBuilder();
        for (LocalMic.Way way : ways) text.append(nameOf(way, projected)).append(": ").append(said.get(way)).append('\n');
        return text.append(best == null ? "스피커에서 소리가 들리지 않았습니다. 스피커 음량을 높이고 \"지연 재기\"를 눌러 주세요." : "가장 빠른 \"" + nameOf(best, projected) + "\"로 켰습니다.").toString();
    }

    private static String tokenOf(LocalMic.Way way) {
        return way.name().toLowerCase(Locale.ROOT);
    }

    private String measureLocal() {
        StringBuilder text = new StringBuilder();
        StringBuilder record = new StringBuilder("Car microphone: ");
        int best = -1;
        boolean bestFast = true;
        for (boolean fast : new boolean[] {true, false}) {
            int ms = -1;
            String where = "소리를 내지 못함";
            if (local.start(fast)) {
                where = local.outputName();
                ms = local.measure();
            }
            record.append(fast ? "fast " : "plain ").append(ms < 0 ? "not heard" : ms + " ms").append(" [").append(local.outputKind()).append("], ");
            text.append(line((fast ? "빠른 방식" : "일반 방식") + " · " + where, ms)).append('\n');
            if (ms >= 0 && (best < 0 || ms < best)) {
                best = ms;
                bestFast = fast;
            }
        }
        record(record + "android " + android.os.Build.VERSION.RELEASE);
        if (carOn) {
            if (best >= 0) local.start(bestFast);
            else local.startBest(null);
        }
        return text.append(best < 0 ? "소리가 들리지 않았습니다. 미디어 음량을 높이고 다시 눌러 주세요." : "입에서 스피커까지 걸린 시간입니다.").toString();
    }

    private static String line(String what, int ms) {
        return what + ": " + (ms < 0 ? "안 들림" : ms + "ms");
    }

    // ---- Echo in the car ----------------------------------------------------------------------------

    /** The names of the site's own setting; "only" leaves the voice to the room and plays what it leaves behind. */
    private static final String[] ECHOES = {"off", "weak", "medium", "strong", "hall", "hallLoud"}, ECHO_NAMES = {"끔", "약하게", "보통", "강하게", "울림만 (늦은 느낌이 줄어듭니다)", "울림만 크게"};
    Button echo;
    private String siteEcho = "off", tone = "original";

    private int echoNumber() {
        return Math.max(0, Arrays.asList(ECHOES).indexOf(getPreferences(MODE_PRIVATE).getString("car echo", siteEcho)));
    }

    private void soundToCar() {
        local.setSound(ECHOES[echoNumber()], tone);
        if (echo != null) echo.setText("울림: " + ECHO_NAMES[echoNumber()].replaceAll(" \\(.*", ""));
    }

    // ---- The panel ---------------------------------------------------------------------------------

    private View build() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(SURFACE);
        web = new WebView(this);
        web.setBackgroundColor(SURFACE);
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(16), dp(4), dp(8), dp(4));
        status = text("", 15, Color.WHITE);
        bar.addView(status, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        toggle = button("열기", RAISED);
        toggle.setOnClickListener(press -> {
            details.setVisibility(details.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
            show();
        });
        bar.addView(toggle, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        root.addView(bar);

        details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        details.setPadding(dp(16), 0, dp(16), dp(12));
        details.setVisibility(View.GONE);
        guide = text("", 14, SOFT);
        details.addView(guide);
        meter = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        meter.setMax(100);
        meter.setProgressTintList(ColorStateList.valueOf(ACCENT));
        meter.setContentDescription("목소리 크기");
        details.addView(meter, spaced());
        LinearLayout buttons = new LinearLayout(this);
        car = button("차에서 부르기", ACCENT);
        car.setOnClickListener(press -> {
            if (carOn) stopCar();
            else if (allowed(Manifest.permission.RECORD_AUDIO)) sing();
            else requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, ASK_CAR);
        });
        measure = button("지연 재기", RAISED);
        measure.setOnClickListener(press -> {
            if (allowed(Manifest.permission.RECORD_AUDIO)) measure();
            else requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, ASK_MEASURE);
        });
        LinearLayout.LayoutParams half = new LinearLayout.LayoutParams(0, dp(48), 1);
        half.setMarginEnd(dp(8));
        buttons.addView(car, half);
        buttons.addView(measure, new LinearLayout.LayoutParams(0, dp(48), 1));
        details.addView(buttons, spaced());
        volume = new LinearLayout(this);
        volume.setGravity(Gravity.CENTER_VERTICAL);
        volume.addView(text("마이크 크기", 14, SOFT));
        SeekBar loudness = new SeekBar(this);
        loudness.setMax(40);
        loudness.setProgress(10);
        loudness.setContentDescription("마이크 크기");
        loudness.setMinimumHeight(dp(48));
        loudness.setProgressTintList(ColorStateList.valueOf(ACCENT));
        loudness.setThumbTintList(ColorStateList.valueOf(Color.WHITE));
        loudness.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int value, boolean byHand) {
                local.setGain(value / 10f);
            }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {}
        });
        volume.addView(loudness, new LinearLayout.LayoutParams(0, dp(48), 1));
        details.addView(volume);
        echo = button("", RAISED);
        echo.setOnClickListener(press -> new AlertDialog.Builder(this).setTitle("울림").setSingleChoiceItems(ECHO_NAMES, echoNumber(), (dialog, number) -> {
            getPreferences(MODE_PRIVATE).edit().putString("car echo", ECHOES[number]).apply();
            soundToCar();
            dialog.dismiss();
        }).show());
        details.addView(echo, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)));
        soundToCar();
        result = text("", 15, Color.WHITE);
        result.setTextIsSelectable(true);
        details.addView(result);
        root.addView(details);
        return root;
    }

    private LinearLayout.LayoutParams spaced() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(10);
        return params;
    }

    private TextView text(String value, int size, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    private Button button(String label, int color) {
        Button view = new Button(this);
        view.setText(label);
        view.setTextColor(Color.WHITE);
        view.setTextSize(15);
        view.setAllCaps(false);
        view.setStateListAnimator(null);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(12));
        view.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(Color.argb(60, 255, 255, 255)), shape, null));
        return view;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void show() {
        if (toggle == null || tv == null) return;
        boolean toTv = tv.live();
        boolean open = details.getVisibility() == View.VISIBLE;
        toggle.setText(open ? "접기" : "열기");
        status.setText(measuring ? "지연을 재는 중" : starting ? "마이크를 켜는 중" : toTv ? "TV로 빠른 마이크 켜짐" : !carOn ? "빠른 마이크 꺼짐" : local.onPhoneSpeaker() ? "휴대폰 스피커라 소리를 막음" : (local.way() == LocalMic.Way.CALL ? "통화용 블루투스" : local.outputName()) + "로 마이크 켜짐");
        // Only what belongs to where the voice goes now: on the TV there is nothing to press for a car.
        guide.setText(toTv ? "TV에 연결되었습니다. 그대로 노래하면 TV에서 목소리가 나옵니다. 울림은 위 화면의 \"마이크 테스트·소리 설정\"에서 고르세요."
                : carOn && local.onPhoneSpeaker() ? "아직 차에 연결되지 않았습니다. 휴대폰을 차의 블루투스나 USB에 연결해 주세요."
                : carOn && inRoom ? "노래와 목소리는 블루투스 스피커로, TV에는 화면만 나옵니다. 울림은 아래에서 고르세요."
                : carOn ? "차 스피커로 목소리가 나옵니다. 운전자는 쓰지 마세요."
                : "TV에서 부르기: 위 화면에서 방에 들어가 마이크를 켜세요. 여기서는 누를 것이 없습니다.\n\n블루투스로 부르기: 휴대폰을 블루투스 스피커에 연결하고, 방에 들어간 화면에서 \"블루투스로 부르기\"를 켜세요.\n\n차에서 부르기: 차를 세우고 휴대폰을 차에 연결한 뒤 아래 버튼을 누르세요. 처음 한 번은 가장 빠른 길을 찾는 소리가 1분쯤 납니다. 운전자는 쓰지 마세요.");
        car.setText(carOn ? inRoom ? "블루투스 마이크 끄기" : "차 마이크 끄기" : "차에서 부르기");
        car.setVisibility(toTv ? View.GONE : View.VISIBLE);
        measure.setVisibility(toTv || carOn ? View.VISIBLE : View.GONE);
        meter.setVisibility(toTv || carOn ? View.VISIBLE : View.GONE);
        echo.setVisibility(carOn && !toTv ? View.VISIBLE : View.GONE);
        volume.setVisibility(carOn && !toTv ? View.VISIBLE : View.GONE);
        enable(car, !measuring && !starting && !toTv);
        enable(measure, !measuring);
        if (carOn || toTv || measuring) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private static void enable(View view, boolean on) {
        view.setEnabled(on);
        view.setAlpha(on ? 1f : 0.5f);
    }

    private void tick() {
        if (isDestroyed()) return;
        if (carOn && !measuring && !starting && local.broken()) startCar(false); // the car was connected or went away
        if (details.getVisibility() == View.VISIBLE) meter.setProgress(Math.round(100 * (tv.live() ? tv.level() : local.running() ? LocalMic.nativeLevel() : 0)));
        main.postDelayed(this::tick, 100);
    }

    // ---- The app's life ----------------------------------------------------------------------------

    @Override
    protected void onStop() {
        super.onStop();
        // Nobody should be heard by an app that is not on the screen.
        stopCar();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        worker.execute(local::stop);
        worker.shutdown();
        tv.dispose();
        web.destroy();
        super.onDestroy();
    }
}
