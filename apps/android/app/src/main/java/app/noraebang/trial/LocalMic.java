package app.noraebang.trial;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

/** The microphone to whatever this phone plays on: the car, or the phone's own speaker. */
final class LocalMic {
    static {
        System.loadLibrary("livemic");
    }

    static native boolean nativeStart(int input, boolean fast, int usage, int output);
    static native void nativeStop();
    static native void nativeGain(float gain);
    static native float nativeLevel();
    static native boolean nativeBroken();
    static native int nativeRate();
    static native int nativeOutputDevice();
    static native int nativeInputDevice();
    static native void nativeSound(int echo, float ratio, boolean robot);
    static native float[] nativeThrough(float[] in, int rate, int echo, float ratio, boolean robot);
    static native boolean nativeListen(float[] tones);
    static native float[] nativeHeard();

    private final AudioManager audio;
    private volatile boolean running;
    private boolean fast = true;
    private float gain = 1f;
    private boolean muted;

    LocalMic(Context context) {
        audio = context.getSystemService(AudioManager.class);
    }

    boolean running() {
        return running;
    }

    boolean fast() {
        return fast;
    }

    /**
     * The ways to a car or a loudspeaker. Android Auto takes what a phone plays as music and keeps it back
     * for most of a second. It carries the voice of the navigation and short signals separately, and what is
     * neither goes to the Bluetooth of the car as if Android Auto were not there. The line for telephone
     * calls is the fastest thing Bluetooth has, with the sound of a telephone. Which of them a car plays,
     * how fast, and whether the song is still heard beside it, only the car can tell: all are tried and heard.
     */
    enum Way {
        MEDIA(1), GUIDANCE(12), SIGNAL(13), BLUETOOTH(11), GAME(14), CALL(2);

        /** AAUDIO_USAGE_*, the kind of sound. */
        final int usage;

        Way(int usage) {
            this.usage = usage;
        }
    }

    private volatile Way way = Way.MEDIA;

    Way way() {
        return way;
    }

    /** Start the way asked for; true when sound can flow. */
    boolean start(boolean fastWay) {
        return start(Way.MEDIA, fastWay);
    }

    /** Takes some seconds when the telephone line opens or closes: never on the main thread. */
    synchronized boolean start(Way asked, boolean fastWay) {
        nativeGain(0f);
        if (asked != Way.CALL && hangUp()) pause(2_000); // the line of the music comes back
        int output = asked == Way.BLUETOOTH ? deviceOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) : 0;
        way = asked;
        fast = fastWay;
        running = !(asked == Way.BLUETOOTH && output == 0) && !(asked == Way.CALL && !call())
                && nativeStart(builtInMicrophone(), fastWay, asked.usage, output);
        // Asked for and not given: the sound would go where it always goes.
        if (running && asked == Way.BLUETOOTH && outputType() != AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) stop();
        if (asked == Way.CALL && !running) hangUp();
        apply();
        return running;
    }

    /**
     * Start by itself: the fast way, unless only the ordinary way reaches the car (some connections
     * take over ordinary sound only). `heardBest`: the way that was the fastest when it was heard.
     */
    synchronized boolean startBest(Way heardBest) {
        boolean started = start(true);
        if (started && !onPhoneSpeaker()) {
            if (heardBest == null || heardBest == Way.MEDIA) return true;
            if (start(heardBest, true) && !onPhoneSpeaker()) return true;
            return start(true);
        }
        if (start(false) && !onPhoneSpeaker()) return true;
        return start(true) || start(false);
    }

    /** The sound goes through another program of the phone: Android Auto, or the screen shown elsewhere. */
    boolean projected() {
        return running && outputType() == AudioDeviceInfo.TYPE_REMOTE_SUBMIX;
    }

    boolean bluetooth() {
        int type = running ? outputType() : 0;
        return type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || lowEnergy(type);
    }

    boolean lowEnergy() {
        return running && lowEnergy(outputType());
    }

    private static boolean lowEnergy(int type) {
        return type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER;
    }

    private int deviceOf(int type) {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (device.getType() == type) return device.getId();
        return 0;
    }

    // ---- The line for telephone calls --------------------------------------------------------------

    /** The automatic tests have no Bluetooth and put another device here. */
    int callType = AudioDeviceInfo.TYPE_BLUETOOTH_SCO;
    private boolean calling;
    private int volumeBefore = -1;

    private boolean call() {
        if (calling) return true;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false;
        AudioDeviceInfo car = null;
        for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices()) if (device.getType() == callType) car = device;
        if (car == null) return false;
        calling = true;
        audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
        if (!audio.setCommunicationDevice(car)) return !hangUp();
        for (int i = 0; i < 40; i++) {
            AudioDeviceInfo now = audio.getCommunicationDevice();
            if (now != null && now.getType() == callType) {
                pause(500);
                // A call has a loudness of its own, which may be turned down since the last one.
                int most = audio.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL);
                volumeBefore = audio.getStreamVolume(AudioManager.STREAM_VOICE_CALL);
                if (volumeBefore < most * 3 / 4) audio.setStreamVolume(AudioManager.STREAM_VOICE_CALL, most * 3 / 4, 0);
                return true;
            }
            pause(100);
        }
        return !hangUp();
    }

    /** True when there was a call to end. */
    private boolean hangUp() {
        if (!calling) return false;
        calling = false;
        nativeStop();
        if (volumeBefore >= 0) audio.setStreamVolume(AudioManager.STREAM_VOICE_CALL, volumeBefore, 0);
        volumeBefore = -1;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice();
        audio.setMode(AudioManager.MODE_NORMAL);
        return true;
    }

    private static void pause(int ms) {
        SystemClock.sleep(ms);
    }

    /** In a call the car may offer its own microphone, far from the mouth and beside the loudspeakers. */
    boolean ownMicrophone() {
        int used = nativeInputDevice();
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) if (device.getId() == used) return device.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC;
        return false;
    }

    /** Where the sound goes, for the operator's list: the kind of device, never its name. */
    String outputKind() {
        switch (outputType()) {
            case AudioDeviceInfo.TYPE_REMOTE_SUBMIX: return "projection";
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP: return "bluetooth";
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: return "bluetooth call";
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_BLE_SPEAKER: return "bluetooth le";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE:
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return "phone speaker";
            default: return "type " + outputType();
        }
    }

    /** Echo and voice tone by the names of the site's settings. */
    void setSound(String echoName, String toneName) {
        nativeSound(Effects.numberOf(echoName), Effects.ratioOf(toneName), toneName.equals("robot"));
    }

    synchronized void stop() {
        running = false;
        nativeStop();
        hangUp();
    }

    /** The output went away, for example when the car was connected or disconnected. */
    boolean broken() {
        return running && nativeBroken();
    }

    void setGain(float value) {
        gain = value;
        apply();
    }

    void setMuted(boolean value) {
        muted = value;
        apply();
    }

    /** On the phone's own speaker the microphone would hear itself and howl. */
    private void apply() {
        nativeGain(running && !muted && !onPhoneSpeaker() ? gain : 0f);
    }

    boolean onPhoneSpeaker() {
        int type = outputType();
        return type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER || type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE || type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE;
    }

    private AudioDeviceInfo output() {
        int id = nativeOutputDevice();
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (device.getId() == id) return device;
        return null;
    }

    private int outputType() {
        AudioDeviceInfo device = output();
        return device == null ? AudioDeviceInfo.TYPE_UNKNOWN : device.getType();
    }

    String outputName() {
        AudioDeviceInfo device = output();
        if (device == null) return "연결된 기기";
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE:
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE:
                return "휴대폰 스피커";
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_BLE_SPEAKER:
                return "블루투스 (" + device.getProductName() + ")";
            case AudioDeviceInfo.TYPE_USB_DEVICE:
            case AudioDeviceInfo.TYPE_USB_ACCESSORY:
            case AudioDeviceInfo.TYPE_USB_HEADSET:
                return "USB (" + device.getProductName() + ")";
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                return "이어폰";
            case AudioDeviceInfo.TYPE_REMOTE_SUBMIX:
                return "안드로이드 오토";
            default:
                return "연결된 기기";
        }
    }

    /** A car offers its own microphone too; the one in the hand is wanted. */
    private int builtInMicrophone() {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) return device.getId();
        return 0;
    }

    /** The automatic tests have no car and no room to hear it in: they listen for the microphone. */
    interface Ears {
        void listen(LocalMic played, boolean song);
        float[] heard(int rate);
    }

    Ears ears;

    /** Play the tones and wait for them; blocks for about ten seconds. -1: not heard. */
    int measure() {
        return listen(false);
    }

    /** While the voice has its way, the tones come as the song does: -1 when the car does not play it beside. */
    int measureSong() {
        return listen(true);
    }

    private int listen(boolean song) {
        int rate = nativeRate();
        float[] track = Tones.track(rate);
        if (!running) return -1;
        AudioTrack player = song ? songOf(Tones.track(48_000)) : null;
        try {
            if (ears != null) ears.listen(this, song);
            if (!nativeListen(song ? new float[track.length] : track)) return -1;
            if (player != null) player.play();
            long until = System.currentTimeMillis() + track.length * 1000L / rate + 3_000;
            while (System.currentTimeMillis() < until) {
                float[] heard = nativeHeard();
                if (heard != null) {
                    if (ears != null) heard = ears.heard(rate);
                    int ms = Tones.delayMs(heard, rate);
                    Log.i("Trial", "TRIAL measured " + (song ? "the song beside " : "") + way + " " + outputName() + ", fast " + fast + ", rate " + rate + ": " + ms + " ms, loudest " + Tones.peak(heard));
                    return ms;
                }
                pause(100);
            }
            return -1;
        } finally {
            if (player != null) player.release();
        }
    }

    private static AudioTrack songOf(float[] sound) {
        AudioTrack player = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(48_000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(sound.length * 4).build();
        player.write(sound, 0, sound.length, AudioTrack.WRITE_BLOCKING);
        return player;
    }
}
