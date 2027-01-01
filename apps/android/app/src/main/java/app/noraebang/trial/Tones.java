package app.noraebang.trial;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Known tones, and finding them again in what the microphone heard. The same way of measuring as the
 * web app (packages/microphone/src/echo-delay.ts), but with room for the long delays of Bluetooth.
 */
final class Tones {
    private Tones() {}

    static final int COUNT = 6;
    static final double LONGEST_SEC = 1.2;
    private static final double SECONDS = 0.08;
    private static final double CLEAR = 6;
    private static final double AGREE_MS = 25;

    /** A short rising tone. */
    static float[] tone(int rate) {
        float[] sound = new float[(int) Math.round(rate * SECONDS)];
        for (int i = 0; i < sound.length; i++) {
            double at = (double) i / rate;
            double window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (sound.length - 1));
            sound[i] = (float) (Math.sin(2 * Math.PI * (500 * at + 2500 * at * at / (2 * SECONDS))) * window * 0.7);
        }
        return sound;
    }

    /** Not evenly apart, so that a beat cannot pass for them. */
    static double startOf(int index) {
        return 0.5 + index * 1.4 + (index % 3) * 0.06;
    }

    /** All tones in a row, with the silence in which they come back. */
    static float[] track(int rate) {
        float[] track = new float[(int) (rate * (startOf(COUNT - 1) + SECONDS + LONGEST_SEC + 0.1))];
        float[] tone = tone(rate);
        for (int n = 0; n < COUNT; n++) System.arraycopy(tone, 0, track, (int) Math.round(startOf(n) * rate), tone.length);
        return track;
    }

    /** The loudest moment, 0 to 1: tells a silent microphone from tones that were not found. */
    static float peak(float[] heard) {
        float peak = 0;
        for (float sample : heard) peak = Math.max(peak, Math.abs(sample));
        return peak;
    }

    /** Milliseconds from playing a tone to hearing it, or -1 when the tones were not clearly heard. */
    static int delayMs(float[] heard, int rate) {
        int every = rate >= 32_000 ? 2 : 1;
        float[] full = tone(rate);
        float[] tone = new float[full.length / every];
        for (int i = 0; i < tone.length; i++) tone[i] = full[i * every];
        int longest = (int) (LONGEST_SEC * rate / every);
        List<Double> found = new ArrayList<>();
        for (int n = 0; n < COUNT; n++) {
            int from = (int) Math.round(startOf(n) * rate);
            if (from + (longest + tone.length) * every > heard.length) continue;
            double[] match = new double[longest];
            int best = 0;
            for (int lag = 0; lag < longest; lag++) {
                double sum = 0;
                for (int i = 0; i < tone.length; i++) sum += tone[i] * heard[from + (lag + i) * every];
                match[lag] = Math.abs(sum);
                if (match[lag] > match[best]) best = lag;
            }
            double top = match[best];
            Arrays.sort(match);
            if (top > 1e-4 && top > match[longest / 2] * CLEAR) found.add(best * every * 1000.0 / rate);
        }
        if (found.isEmpty()) return -1;
        Collections.sort(found);
        double centre = found.get(found.size() / 2);
        List<Double> agreeing = new ArrayList<>();
        for (double ms : found) if (Math.abs(ms - centre) <= AGREE_MS) agreeing.add(ms);
        return agreeing.size() * 2 < COUNT ? -1 : (int) Math.round(agreeing.get(agreeing.size() / 2));
    }
}
