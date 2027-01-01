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

    static native boolean nativeStart(int input, boolean fast);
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

    /** Start the way asked for; true when sound can flow. */
    boolean start(boolean fastWay) {
        fast = fastWay;
        nativeGain(0f);
        running = nativeStart(builtInMicrophone(), fastWay);
        apply();
        return running;
    }

    /**
     * Start by itself: the fast way, unless only the ordinary way reaches the car (some connections
     * take over ordinary sound only).
     */
    boolean startBest() {
        boolean started = start(true);
        if (started && !onPhoneSpeaker()) return true;
        if (start(false) && !onPhoneSpeaker()) return true;
        return start(true) || start(false);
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
            default:
                return "연결된 기기 (종류 " + device.getType() + ")";
        }
    }

    /** A car offers its own microphone too; the one in the hand is wanted. */
    private int builtInMicrophone() {
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) return device.getId();
        return 0;
    }

    /** Play the tones and wait for them; blocks for about ten seconds. -1: not heard. */
    int measure() {
        int rate = nativeRate();
        float[] track = Tones.track(rate);
        if (!running || !nativeListen(track)) return -1;
        long until = System.currentTimeMillis() + track.length * 1000L / rate + 3_000;
        while (System.currentTimeMillis() < until) {
            float[] heard = nativeHeard();
            if (heard != null) {
                int ms = Tones.delayMs(heard, rate);
                Log.i("Trial", "TRIAL measured " + outputName() + ", fast " + fast + ", rate " + rate + ": " + ms + " ms, loudest " + Tones.peak(heard));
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
