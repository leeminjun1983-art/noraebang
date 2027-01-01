package app.noraebang.trial;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.MediaRecorder;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.DataChannel;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.Priority;
import org.webrtc.RTCStats;
import org.webrtc.RtpParameters;
import org.webrtc.RtpReceiver;
import org.webrtc.RtpSender;
import org.webrtc.RtpTransceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.audio.JavaAudioDeviceModule;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * The microphone to the TV, without the browser of the phone. The karaoke page still finds the TV and
 * carries the set-up messages; `mic-shim.js` hands them over, and the sound itself goes from here
 * straight to the TV.
 */
final class TvMic {
    interface Events {
        void send(JSONObject message);
        void stateChanged(boolean live);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Events events;
    private final JavaAudioDeviceModule device;
    private final PeerConnectionFactory factory;
    private PeerConnection peer;
    private AudioSource source;
    private int peerId = -1;
    private boolean connected;

    private volatile boolean muted;
    private volatile float level;
    /** Tones on their way to the TV and what the microphone hears meanwhile; touched by the audio thread. */
    private volatile Listening listening;

    private static final class Listening {
        final float[] heard;
        final float[] tones;
        final int rate;
        int at;
        volatile boolean done;

        Listening(int rate) {
            this.rate = rate;
            tones = Tones.track(rate);
            heard = new float[tones.length];
        }
    }
    private volatile int rate = 48_000;

    // ---- The ways a TV can play (D-257, packages/microphone/src/route.ts) --------------------------

    /** How a TV plays unless it says something else ("context" and "direct" were slower on the TV at home). */
    private static final String ORDINARY = "element";
    private static final int FASTER_MS = 10;
    private static final int MOST_WAITING_BYTES = 6_000;
    /** All use of the two channels happens here, one after the other, so that none is used after its end. */
    private final ExecutorService sending = Executors.newSingleThreadExecutor();
    private DataChannel control;
    private DataChannel sound;
    private volatile boolean pieces;
    private volatile String route = ORDINARY;
    private volatile String note = "";
    private final LinkedBlockingQueue<String> answered = new LinkedBlockingQueue<>();
    private int number;

    // ---- The phone's fastest microphone (engine.cpp) ----------------------------------------------

    private static native boolean micStart(int input, int rate);
    private static native void micStop();
    private static native boolean micBroken();
    private static native int micKind();
    private static native int micMissed();
    private static native boolean micRead(ByteBuffer into, int frames);

    private final AudioManager audio;
    private final WifiManager.WifiLock wifi;
    private final SharedPreferences memory;
    /** Wanted (kept between starts), and really running. */
    private volatile boolean fast;
    private volatile boolean fastRuns;
    private volatile int empty;
    /** Pieces of 10 ms, and those that came more than 5 ms after their time: the TV waits for these. */
    private volatile int sent;
    private volatile int late;
    private long leftAt;

    private final Effects effects = new Effects(48_000);
    /** What the page chose last, for the tests. */
    volatile String chosen = "";

    TvMic(Context context, Events events) {
        System.loadLibrary("livemic");
        this.events = events;
        audio = context.getSystemService(AudioManager.class);
        // Without it the phone's Wi-Fi sleeps for moments, and the TV waits longer to be safe.
        wifi = context.getApplicationContext().getSystemService(WifiManager.class).createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "noraebang:mic");
        wifi.setReferenceCounted(false);
        memory = context.getSharedPreferences("mic", Context.MODE_PRIVATE);
        fast = memory.getBoolean("fast", true);
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.getApplicationContext()).createInitializationOptions());
        device = JavaAudioDeviceModule.builder(context.getApplicationContext())
                // Android's own source for singing: as little delay as the phone can do, no call processing.
                .setAudioSource(MediaRecorder.AudioSource.VOICE_PERFORMANCE)
                .setSampleRate(48_000)
                .setUseHardwareAcousticEchoCanceler(false)
                .setUseHardwareNoiseSuppressor(false)
                .setAudioBufferCallback(this::onMicrophone)
                .createAudioDeviceModule();
        factory = PeerConnectionFactory.builder().setAudioDeviceModule(device).createPeerConnectionFactory();
    }

    /** Every 10 ms of the microphone, before it is sent. */
    private long onMicrophone(ByteBuffer buffer, int format, int channels, int sampleRate, int bytes, long capturedAt) {
        rate = sampleRate;
        if (format != AudioFormat.ENCODING_PCM_16BIT) return capturedAt;
        // The newest sound of the fast microphone instead of WebRTC's own; if it fails, that one stays.
        if (fastRuns && channels == 1 && sampleRate == 48_000) {
            boolean plain = sounds(buffer, bytes);
            if (micRead(buffer, bytes / 2)) {
                // A phone that gives its sound to only one of the two leaves the fast one empty.
                empty = plain && !sounds(buffer, bytes) ? empty + 1 : 0;
                if (empty > 50) fastRuns = false;
            }
        }
        long leaves = System.nanoTime();
        sent++;
        if (leaves - leftAt > 15_000_000) late++;
        leftAt = leaves;
        ByteBuffer sound = buffer.duplicate().order(ByteOrder.nativeOrder());
        ByteBuffer piece = pieces ? ByteBuffer.allocateDirect(2 + bytes / channels).order(ByteOrder.LITTLE_ENDIAN) : null;
        if (piece != null) piece.putShort((short) number++);
        Listening now = listening;
        if (now != null && now.done) now = null;
        int peak = 0;
        Effects sing = now == null && !muted && channels == 1 && sampleRate == 48_000 ? effects : null;
        for (int at = 0; at + 1 < bytes; at += 2) {
            short heard = sound.getShort(at);
            peak = Math.max(peak, Math.abs(heard));
            short sent = muted ? 0 : sing == null ? heard : (short) Math.round(sing.next(heard / 32767f) * 32767);
            if (now != null && (at / 2) % channels == 0) {
                if (now.at < now.tones.length) {
                    now.heard[now.at] = heard / 32768f;
                    sent = (short) (now.tones[now.at] * 32767);
                    now.at++;
                }
            }
            sound.putShort(at, sent);
            if (piece != null && (at / 2) % channels == 0) piece.putShort(sent);
        }
        if (piece != null) {
            piece.flip();
            sendPiece(piece);
        }
        if (now != null && now.at >= now.tones.length) now.done = true;
        level = Math.max(peak / 32768f, level * 0.9f);
        return capturedAt;
    }

    private static boolean sounds(ByteBuffer buffer, int bytes) {
        for (int at = 0; at + 7 < bytes; at += 8) if (buffer.getLong(at) != 0) return true;
        return false;
    }

    boolean live() {
        return connected;
    }

    float level() {
        return level;
    }

    private void sendPiece(ByteBuffer piece) {
        try {
            sending.execute(() -> {
                // Pieces that wait here are late already: better to leave them out.
                if (sound != null && sound.state() == DataChannel.State.OPEN && sound.bufferedAmount() < MOST_WAITING_BYTES) sound.send(new DataChannel.Buffer(piece, true));
            });
        } catch (java.util.concurrent.RejectedExecutionException closed) {
            // The app is closing.
        }
    }

    private void onAnswer(String text) {
        try {
            JSONObject said = new JSONObject(text);
            String now = said.getString("route");
            note = said.optString("note", "").replaceAll("[^\\w .,:/-]", "");
            route = now;
            pieces = now.equals("direct");
            answered.offer(now);
        } catch (JSONException unknown) {
            // Not an answer.
        }
    }

    /** Asks the TV to play this way. Returns how it plays now; null when it does not answer. */
    String ask(String way, boolean keep) {
        try {
            answered.clear();
            byte[] text = new JSONObject().put("route", way).put("rate", rate).put("keep", keep).toString().getBytes(StandardCharsets.UTF_8);
            sending.execute(() -> {
                if (control != null && control.state() == DataChannel.State.OPEN) control.send(new DataChannel.Buffer(ByteBuffer.wrap(text), false));
            });
            return answered.poll(4, TimeUnit.SECONDS);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        } catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    /** Echo and voice tone by the names of the site's settings. */
    void setSound(String echoName, String toneName) {
        chosen = echoName + " " + toneName;
        effects.set(echoName, toneName);
    }

    private void setFast(boolean on) {
        fast = on;
        fastRuns = false;
        empty = sent = late = 0;
        if (on && peer != null) fastRuns = micStart(builtInMicrophone(), 48_000);
        else micStop();
    }

    private int builtInMicrophone() {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) return device.getId();
        return 0;
    }

    /** What of the quick ways is really in use, for the record. */
    private String state() {
        return (fastRuns && !micBroken() ? "mic " + micKind() + " missed " + micMissed() : "mic plain") + " late " + late + "/" + sent;
    }

    static final class Heard {
        /** Of the microphone that stays on; -1: not heard. */
        int ms = -1;
        String kept = "?";
        /** Technical values for the record. */
        String note = "";
        /** One entry for each microphone: its name and its delay. */
        final Map<String, Integer> ways = new java.util.LinkedHashMap<>();
    }

    /** The way with the smallest delay; the present one when nothing else is clearly faster. */
    static String fastest(Map<String, Integer> ways, String now) {
        String best = now;
        for (Map.Entry<String, Integer> way : ways.entrySet()) {
            int ms = way.getValue();
            int most = ways.getOrDefault(best, -1);
            // A few ms are chance.
            if (ms >= 0 && (most < 0 || ms < most - (best.equals(now) ? FASTER_MS : 0))) best = way.getKey();
        }
        return best;
    }

    /** Blocks for about 40 seconds: the fast and the ordinary microphone; the faster one stays on. */
    Heard measureWays() {
        Heard heard = new Heard();
        boolean before = fast;
        for (boolean way : new boolean[] {before, !before}) {
            if (!connected) break;
            switchTo(way);
            pause(8_000); // the TV needs a while to trust that the sound comes evenly
            heard.ways.put(way ? "fast" : "plain", measure());
            heard.note += (way ? "fast [" : "plain [") + state() + "] ";
        }
        heard.kept = fastest(heard.ways, before ? "fast" : "plain");
        heard.ms = heard.ways.getOrDefault(heard.kept, -1);
        switchTo(heard.kept.equals("fast"));
        memory.edit().putBoolean("fast", fast).apply();
        heard.note += "tv " + route + " [" + note + "]";
        return heard;
    }

    private void switchTo(boolean way) {
        if (way == fast && fastRuns == way) return;
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        main.post(() -> {
            setFast(way);
            done.countDown();
        });
        try {
            done.await(3, TimeUnit.SECONDS);
        } catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
        }
    }

    /**
     * What arrives before the TV has started to play waits there, and everything after it waits behind it:
     * the voice was up to a second late and caught up only within half a minute. So sending begins later.
     */
    private static final int TV_READY_MS = 2_500;
    private boolean begun;

    /** The sound goes ahead of everything else this phone sends, and has room to sound like singing. */
    private static void send(PeerConnection current, boolean on) {
        for (RtpSender sender : current.getSenders()) {
            if (sender.track() == null) continue;
            RtpParameters parameters = sender.getParameters();
            for (RtpParameters.Encoding encoding : parameters.encodings) {
                encoding.active = on;
                encoding.networkPriority = Priority.HIGH;
                encoding.maxBitrateBps = 96_000;
            }
            sender.setParameters(parameters);
        }
    }

    private static void pause(int ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
        }
    }

    /** Blocks for about ten seconds. -1: the TV was not heard. */
    int measure() {
        Listening mine = new Listening(rate);
        listening = mine;
        long until = System.currentTimeMillis() + mine.tones.length * 1000L / mine.rate + 3_000;
        try {
            while (!mine.done && System.currentTimeMillis() < until) Thread.sleep(100);
        } catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
        }
        listening = null;
        int ms = mine.done ? Tones.delayMs(mine.heard, mine.rate) : -1;
        Log.i("Trial", "TRIAL measured TV (" + route + ", " + state() + "): " + ms + " ms, loudest " + Tones.peak(mine.heard));
        return ms;
    }

    // ---- Messages of the page (main thread) ------------------------------------------------------

    void handle(String op, JSONObject message) throws JSONException {
        if (op.equals("sound")) {
            setSound(message.optString("echo", "off"), message.optString("tone", "original"));
            return;
        }
        if (op.equals("mute")) {
            muted = message.getBoolean("muted");
            return;
        }
        int id = message.getInt("pc");
        if (op.equals("create")) {
            create(id, message.optJSONArray("iceServers"));
            return;
        }
        if (peer == null || id != peerId) {
            if (message.has("id")) answer(message, null, "closed");
            return;
        }
        PeerConnection current = peer;
        switch (op) {
            case "offer":
                MediaConstraints wants = new MediaConstraints();
                wants.mandatory.add(new MediaConstraints.KeyValuePair("OfferToReceiveAudio", "false"));
                current.createOffer(new Sdp(message), wants);
                break;
            case "local":
                current.setLocalDescription(new Sdp(message), new SessionDescription(SessionDescription.Type.OFFER, message.getString("sdp")));
                break;
            case "remote":
                current.setRemoteDescription(new Sdp(message), new SessionDescription(SessionDescription.Type.ANSWER, message.getString("sdp")));
                break;
            case "ice":
                current.addIceCandidate(new IceCandidate(message.optString("sdpMid", "0"), message.optInt("sdpMLineIndex", 0), message.getString("candidate")));
                answer(message, null, null);
                break;
            case "stats":
                current.getStats(report -> {
                    Double roundTrip = null;
                    for (RTCStats stats : report.getStatsMap().values()) {
                        Map<String, Object> of = stats.getMembers();
                        if (stats.getType().equals("candidate-pair") && Boolean.TRUE.equals(of.get("nominated")) && of.get("currentRoundTripTime") instanceof Double) roundTrip = (Double) of.get("currentRoundTripTime");
                    }
                    Double found = roundTrip;
                    main.post(() -> answer(message, found, null));
                });
                break;
            case "close":
                close();
                break;
            default:
                break;
        }
    }

    private void create(int id, JSONArray servers) throws JSONException {
        close();
        List<PeerConnection.IceServer> list = new ArrayList<>();
        for (int i = 0; servers != null && i < servers.length(); i++) {
            JSONArray urls = servers.getJSONObject(i).optJSONArray("urls");
            for (int n = 0; urls != null && n < urls.length(); n++) list.add(PeerConnection.IceServer.builder(urls.getString(n)).createIceServer());
        }
        PeerConnection.RTCConfiguration configuration = new PeerConnection.RTCConfiguration(list);
        configuration.enableDscp = true;
        configuration.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        PeerConnection made = factory.createPeerConnection(configuration, new Observer(id));
        if (made == null) {
            emit("state", id, "failed");
            return;
        }
        MediaConstraints plain = new MediaConstraints();
        for (String name : new String[] {"googEchoCancellation", "googNoiseSuppression", "googAutoGainControl", "googHighpassFilter"}) plain.mandatory.add(new MediaConstraints.KeyValuePair(name, "false"));
        source = factory.createAudioSource(plain);
        AudioTrack voice = factory.createAudioTrack("voice", source);
        made.addTransceiver(voice, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, Collections.singletonList("voice")));
        send(made, false);
        begun = false;
        DataChannel.Init loose = new DataChannel.Init();
        loose.ordered = false;
        loose.maxRetransmits = 0;
        DataChannel first = made.createDataChannel("gk-route", new DataChannel.Init());
        DataChannel second = made.createDataChannel("gk-sound", loose);
        first.registerObserver(new DataChannel.Observer() {
            @Override public void onBufferedAmountChange(long before) {}
            @Override public void onStateChange() {}
            @Override public void onMessage(DataChannel.Buffer buffer) {
                byte[] text = new byte[buffer.data.remaining()];
                buffer.data.get(text);
                onAnswer(new String(text, StandardCharsets.UTF_8));
            }
        });
        sending.execute(() -> {
            control = first;
            sound = second;
        });
        peer = made;
        peerId = id;
        events.stateChanged(false);
    }

    void close() {
        PeerConnection old = peer;
        peer = null;
        peerId = -1;
        connected = false;
        level = 0;
        pieces = false;
        fastRuns = false;
        micStop();
        if (wifi.isHeld()) wifi.release();
        route = ORDINARY;
        if (old != null) {
            try {
                sending.submit(() -> {
                    if (control != null) {
                        control.unregisterObserver();
                        control.dispose();
                    }
                    if (sound != null) sound.dispose();
                    control = null;
                    sound = null;
                }).get();
            } catch (InterruptedException | ExecutionException failed) {
                Log.w("Trial", "channels were not closed", failed);
            }
            old.dispose();
        }
        if (source != null) source.dispose();
        source = null;
        events.stateChanged(false);
    }

    void dispose() {
        close();
        sending.shutdown();
        factory.dispose();
        device.release();
    }

    private void answer(JSONObject request, Object value, String error) {
        try {
            events.send(new JSONObject().put("id", request.getInt("id")).put("value", value == null ? JSONObject.NULL : value).put("error", error == null ? JSONObject.NULL : error));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void emit(String event, int id, Object value) {
        try {
            events.send(new JSONObject().put("event", event).put("pc", id).put("value", value));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private final class Sdp implements SdpObserver {
        private final JSONObject request;

        Sdp(JSONObject request) {
            this.request = request;
        }

        @Override public void onCreateSuccess(SessionDescription made) {
            main.post(() -> answer(request, made.description, null));
        }
        @Override public void onSetSuccess() {
            main.post(() -> answer(request, null, null));
        }
        @Override public void onCreateFailure(String why) {
            main.post(() -> answer(request, null, String.valueOf(why)));
        }
        @Override public void onSetFailure(String why) {
            main.post(() -> answer(request, null, String.valueOf(why)));
        }
    }

    private final class Observer implements PeerConnection.Observer {
        private final int id;

        Observer(int id) {
            this.id = id;
        }

        @Override public void onIceCandidate(IceCandidate candidate) {
            main.post(() -> {
                try {
                    if (id == peerId) emit("ice", id, new JSONObject().put("candidate", candidate.sdp).put("sdpMid", candidate.sdpMid).put("sdpMLineIndex", candidate.sdpMLineIndex));
                } catch (JSONException impossible) {
                    throw new IllegalStateException(impossible);
                }
            });
        }
        @Override public void onConnectionChange(PeerConnection.PeerConnectionState state) {
            main.post(() -> {
                if (id != peerId) return;
                connected = state == PeerConnection.PeerConnectionState.CONNECTED;
                if (connected && !begun) {
                    begun = true;
                    PeerConnection current = peer;
                    wifi.acquire();
                    main.postDelayed(() -> {
                        if (peer != current) return;
                        if (fast) setFast(true);
                        send(current, true);
                    }, TV_READY_MS);
                }
                emit("state", id, state.name().toLowerCase(java.util.Locale.ROOT));
                events.stateChanged(connected);
            });
        }
        @Override public void onSignalingChange(PeerConnection.SignalingState state) {}
        @Override public void onIceConnectionChange(PeerConnection.IceConnectionState state) {}
        @Override public void onIceConnectionReceivingChange(boolean receiving) {}
        @Override public void onIceGatheringChange(PeerConnection.IceGatheringState state) {}
        @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) {}
        @Override public void onAddStream(MediaStream stream) {}
        @Override public void onRemoveStream(MediaStream stream) {}
        @Override public void onDataChannel(DataChannel channel) {}
        @Override public void onRenegotiationNeeded() {}
        @Override public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) {}
    }
}
