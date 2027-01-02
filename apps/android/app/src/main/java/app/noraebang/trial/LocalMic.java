package app.noraebang.trial;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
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
    static native boolean nativeListen(float[] tones);
    static native float[] nativeHeard();

    private final AudioManager audio;
    private boolean running;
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
     * The ways to a car. Android Auto takes what a phone plays as music and keeps it back for most of a
     * second. It carries the voice of the navigation and short signals separately, and what is neither goes
     * to the Bluetooth of the car as if Android Auto were not there. Which of them a car plays, and how
     * fast, only the car can tell: all are tried and heard.
     */
    enum Way {
        MEDIA(1, "안드로이드 오토 기본 길"), GUIDANCE(12, "안드로이드 오토 안내 음성 길"), SIGNAL(13, "안드로이드 오토 알림음 길"), BLUETOOTH(11, "차 블루투스로 바로");

        /** AAUDIO_USAGE_*, the kind of sound. */
        final int usage;
        final String label;

        Way(int usage, String label) {
            this.usage = usage;
            this.label = label;
        }
    }

    private Way way = Way.MEDIA;

    Way way() {
        return way;
    }

    /** Start the way asked for; true when sound can flow. */
    boolean start(boolean fastWay) {
        return start(Way.MEDIA, fastWay);
    }

    boolean start(Way asked, boolean fastWay) {
        int output = asked == Way.BLUETOOTH ? carBluetooth() : 0;
        way = asked;
        fast = fastWay;
        nativeGain(0f);
        running = !(asked == Way.BLUETOOTH && output == 0) && nativeStart(builtInMicrophone(), fastWay, asked.usage, output);
        // Asked for and not given: the sound would go where it always goes.
        if (running && asked == Way.BLUETOOTH && outputType() != AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) stop();
        apply();
        return running;
    }

    /**
     * Start by itself: the fast way, unless only the ordinary way reaches the car (some connections
     * take over ordinary sound only). With Android Auto the way that was the fastest when it was heard.
     */
    boolean startBest(Way heardBest) {
        boolean started = start(true);
        if (started && projected()) {
            if (heardBest == null || heardBest == Way.MEDIA) return true;
            if (start(heardBest, true) && !onPhoneSpeaker()) return true;
            return start(true);
        }
        if (started && !onPhoneSpeaker()) return true;
        if (start(false) && !onPhoneSpeaker()) return true;
        return start(true) || start(false);
    }

    /** The sound goes through another program of the phone: Android Auto, or the screen shown elsewhere. */
    boolean projected() {
        return running && outputType() == AudioDeviceInfo.TYPE_REMOTE_SUBMIX;
    }

    /** The loudspeaker of the car as an ordinary Bluetooth device, 0 when it is not connected as one. */
    private int carBluetooth() {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return device.getId();
        return 0;
    }

    /** Where the sound goes, for the operator's list: the kind of device, never its name. */
    String outputKind() {
        switch (outputType()) {
            case AudioDeviceInfo.TYPE_REMOTE_SUBMIX: return "projection";
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP: return "bluetooth";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE:
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return "phone speaker";
            default: return "type " + outputType();
        }
    }

    void stop() {
        running = false;
        nativeStop();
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
        void listen(LocalMic played);
        float[] heard(int rate);
    }

    Ears ears;

    /** Play the tones and wait for them; blocks for about ten seconds. -1: not heard. */
    int measure() {
        int rate = nativeRate();
        float[] track = Tones.track(rate);
        if (!running) return -1;
        if (ears != null) ears.listen(this);
        if (!nativeListen(track)) return -1;
        long until = System.currentTimeMillis() + track.length * 1000L / rate + 3_000;
        while (System.currentTimeMillis() < until) {
            float[] heard = nativeHeard();
            if (heard != null) {
                if (ears != null) heard = ears.heard(rate);
                int ms = Tones.delayMs(heard, rate);
                Log.i("Trial", "TRIAL measured " + way + " " + outputName() + ", fast " + fast + ", rate " + rate + ": " + ms + " ms, loudest " + Tones.peak(heard));
                return ms;
            }
            try {
                Thread.sleep(100);
            } catch (InterruptedException stop) {
                Thread.currentThread().interrupt();
                return -1;
            }
        }
        return -1;
    }
}
