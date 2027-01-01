package app.noraebang.trial;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaRecorder;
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
import org.webrtc.RTCStats;
import org.webrtc.RtpReceiver;
import org.webrtc.RtpTransceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.audio.JavaAudioDeviceModule;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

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

    TvMic(Context context, Events events) {
        this.events = events;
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
        ByteBuffer sound = buffer.duplicate().order(ByteOrder.nativeOrder());
        Listening now = listening;
        if (now != null && now.done) now = null;
        int peak = 0;
        for (int at = 0; at + 1 < bytes; at += 2) {
            short heard = sound.getShort(at);
            peak = Math.max(peak, Math.abs(heard));
            short sent = muted ? 0 : heard;
            if (now != null && (at / 2) % channels == 0) {
                if (now.at < now.tones.length) {
                    now.heard[now.at] = heard / 32768f;
                    sent = (short) (now.tones[now.at] * 32767);
                    now.at++;
                }
            }
            sound.putShort(at, sent);
        }
        if (now != null && now.at >= now.tones.length) now.done = true;
        level = Math.max(peak / 32768f, level * 0.9f);
        return capturedAt;
    }

    boolean live() {
        return connected;
    }

    float level() {
        return level;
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
        Log.i("Trial", "TRIAL measured TV: " + ms + " ms, loudest " + Tones.peak(mine.heard));
        return ms;
    }

    // ---- Messages of the page (main thread) ------------------------------------------------------

    void handle(String op, JSONObject message) throws JSONException {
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
        if (old != null) old.dispose();
        if (source != null) source.dispose();
        source = null;
        events.stateChanged(false);
    }

    void dispose() {
        close();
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
