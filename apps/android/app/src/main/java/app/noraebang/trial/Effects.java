package app.noraebang.trial;

/**
 * Echo, hall and voice tones on the way to the TV, with the names and the strengths of the site's own
 * settings (apps/web/src/lib/voice-audio.ts, D-249, D-250, D-252). The untouched voice passes without any
 * delay: only what is added to it takes its time.
 */
final class Effects {
    /** Repeats of the voice: how loud the first is, what is left of it in the next, and their distance. */
    private enum Echo {
        OFF(0, 0, 0.16, 0, 0, false),
        WEAK(0.25, 0.25, 0.16, 0.10, 1.1, false),
        MEDIUM(0.4, 0.4, 0.19, 0.18, 1.4, false),
        STRONG(0.55, 0.55, 0.22, 0.28, 1.8, false),
        HALL(0, 0, 0.16, 0.24, 1.4, true),
        HALL_LOUD(0, 0, 0.16, 0.90, 1.6, true);

        final float level, feedback, seconds, hall, ring;
        /** Only the ringing is sent, not the voice itself. */
        final boolean only;

        Echo(double level, double feedback, double seconds, double hall, double ring, boolean only) {
            this.level = (float) level;
            this.feedback = (float) feedback;
            this.seconds = (float) seconds;
            this.hall = (float) hall;
            this.ring = (float) ring;
            this.only = only;
        }
    }

    /** For effects.h, which keeps the same list. */
    static int numberOf(String echoName) {
        return echoOf(echoName).ordinal();
    }

    private static Echo echoOf(String name) {
        switch (name) {
            case "weak": return Echo.WEAK;
            case "medium": return Echo.MEDIUM;
            case "strong": return Echo.STRONG;
            case "hall": return Echo.HALL;
            case "hallLoud": return Echo.HALL_LOUD;
            default: return Echo.OFF;
        }
    }

    static float ratioOf(String tone) {
        switch (tone) {
            case "high": return 1.26f;
            case "low": return 0.79f;
            case "child": return 1.6f;
            case "giant": return 0.63f;
            default: return 1f;
        }
    }

    /** Lengths without a common measure, 30 to 67 ms: the ringing gets dense and has no tone of its own. */
    private static final int[] LINES = {1427, 1693, 1901, 2153, 2381, 2659, 2909, 3221};
    private static final int[] SPREAD = {241, 397, 557};

    private final float rate;
    private final Voice voice;
    private final float[] repeats;
    private int repeatAt;
    private final Filter repeatLow, repeatHigh, hallLow, hallHigh;
    private final float[][] lines = new float[LINES.length][];
    private final float[] damp = new float[LINES.length];
    private final int[] lineAt = new int[LINES.length];
    private final float[] keep = new float[LINES.length];
    private final float[][] spread = new float[SPREAD.length][];
    private final int[] spreadAt = new int[SPREAD.length];
    /** What is on now; each moves to what is wanted within a few ms, so that a change does not click. */
    private float dry = 1, level, hall, feedback, seconds = 0.16f;
    private float loudness;

    private volatile Echo echo = Echo.OFF;
    private volatile float ratio = 1;
    private volatile boolean robot;

    Effects(int rate) {
        this.rate = rate;
        voice = new Voice(rate);
        repeats = new float[rate];
        repeatLow = Filter.highpass(180, rate);
        repeatHigh = Filter.lowpass(3800, rate);
        hallLow = Filter.highpass(200, rate);
        hallHigh = Filter.lowpass(4200, rate);
        for (int i = 0; i < lines.length; i++) lines[i] = new float[Math.round(LINES[i] * rate / 48_000f)];
        for (int i = 0; i < spread.length; i++) spread[i] = new float[Math.round(SPREAD[i] * rate / 48_000f)];
    }

    void set(String echoName, String tone) {
        echo = echoOf(echoName);
        ratio = ratioOf(tone);
        robot = tone.equals("robot");
    }

    /** One sample, -1 to 1. */
    float next(float in) {
        Echo wanted = echo;
        float soft = 0.0015f;
        dry += ((wanted.only ? 0 : 1) - dry) * soft;
        level += (wanted.level - level) * soft;
        hall += (wanted.hall - hall) * soft;
        feedback += (wanted.feedback - feedback) * soft;
        if (level < 1e-3f) seconds = wanted.seconds;
        else seconds += Math.max(-2e-6f, Math.min(2e-6f, wanted.seconds - seconds));

        float sung = voice.next(in, ratio, robot);
        float out = sung * dry;
        boolean off = wanted == Echo.OFF && level < 1e-4f && hall < 1e-4f;
        if (off) return dry > 0.999f && ratio == 1 && !robot ? sung : limit(out);

        // The repeats.
        float back = seconds * rate;
        int whole = (int) back;
        float part = back - whole;
        float old = repeats[index(repeatAt - whole, repeats.length)] * (1 - part) + repeats[index(repeatAt - whole - 1, repeats.length)] * part;
        float repeat = repeatHigh.next(old);
        repeats[repeatAt] = repeatLow.next(sung) + repeat * feedback;
        repeatAt = (repeatAt + 1) % repeats.length;
        out += repeat * level;

        // The hall; it also rings after the repeats, as a room does.
        float into = hallHigh.next(hallLow.next(sung + repeat * level));
        if (wanted == Echo.HALL_LOUD) {
            // About as loud as the voice: quiet parts come up, loud beginnings are held down.
            loudness += (Math.abs(into) - loudness) * (Math.abs(into) > loudness ? 0.01f : 0.00015f);
            into *= (float) Math.sqrt(0.1f / Math.max(0.02f, loudness));
        }
        out += ring(into, wanted.ring > 0 ? wanted.ring : 1.1f) * hall;
        return limit(out);
    }

    private float ring(float in, float seconds) {
        for (int i = 0; i < spread.length; i++) {
            float[] line = spread[i];
            float old = line[spreadAt[i]];
            float now = in + old * 0.6f;
            line[spreadAt[i]] = now;
            spreadAt[i] = (spreadAt[i] + 1) % line.length;
            in = old - now * 0.6f;
        }
        float sum = 0;
        for (int i = 0; i < lines.length; i++) {
            // High sounds die away first.
            damp[i] += (lines[i][lineAt[i]] - damp[i]) * 0.7f;
            keep[i] = damp[i];
            sum += keep[i];
        }
        float out = 0;
        float shared = sum * 2f / lines.length;
        for (int i = 0; i < lines.length; i++) {
            float left = (float) Math.exp(-6.9078f * lines[i].length / (seconds * rate));
            lines[i][lineAt[i]] = in + (keep[i] - shared) * left + 1e-20f;
            lineAt[i] = (lineAt[i] + 1) % lines[i].length;
            out += (i % 2 == 0 ? keep[i] : -keep[i]);
        }
        return out * 0.5f;
    }

    private static int index(int at, int size) {
        int index = at % size;
        return index < 0 ? index + size : index;
    }

    /** Untouched up to 0.8; above that it bends instead of breaking. */
    static float limit(float value) {
        float size = Math.abs(value);
        if (size <= 0.8f) return value;
        return Math.signum(value) * (0.8f + 0.2f * (float) Math.tanh((size - 0.8f) / 0.2f));
    }

    /** One step of a second-order filter (Audio EQ Cookbook, Q 0.707). */
    private static final class Filter {
        private final float b0, b1, b2, a1, a2;
        private float x1, x2, y1, y2;

        private Filter(double b0, double b1, double b2, double a0, double a1, double a2) {
            this.b0 = (float) (b0 / a0);
            this.b1 = (float) (b1 / a0);
            this.b2 = (float) (b2 / a0);
            this.a1 = (float) (a1 / a0);
            this.a2 = (float) (a2 / a0);
        }
        static Filter lowpass(double hz, double rate) {
            double w = 2 * Math.PI * Math.min(hz, rate * 0.45) / rate;
            double c = Math.cos(w);
            double a = Math.sin(w) / (2 * 0.7071);
            return new Filter((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a);
        }
        static Filter highpass(double hz, double rate) {
            double w = 2 * Math.PI * Math.min(hz, rate * 0.45) / rate;
            double c = Math.cos(w);
            double a = Math.sin(w) / (2 * 0.7071);
            return new Filter((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a);
        }
        float next(float x) {
            float y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1;
            x1 = x;
            y2 = y1;
            y1 = Math.abs(y) < 1e-15f ? 0 : y;
            return y;
        }
    }

    /** The same change of pitch as `gk-voice` of the site (apps/web/public/audio/voice.js). */
    private static final class Voice {
        private static final int SIZE = 8192;
        private static final int MASK = SIZE - 1;
        private final float[] ring = new float[SIZE];
        private final int fade, minLag, maxLag, window;
        private final double step;
        private int write;
        private float delay = 8, oldDelay;
        private int fading;
        private double phase;

        Voice(int rate) {
            fade = Math.round(rate * 0.005f);
            minLag = Math.round(rate * 0.0025f);
            maxLag = Math.round(rate * 0.014f);
            window = Math.round(rate * 0.01f);
            step = 2 * Math.PI * 55 / rate;
        }

        float next(float sample, float ratio, boolean robot) {
            ring[write & MASK] = sample;
            write = (write + 1) & 0x3fffffff;
            float value = sample;
            if (Math.abs(ratio - 1) > 0.001f) {
                delay += 1 - ratio;
                if (fading > 0) oldDelay += 1 - ratio;
                else if ((ratio > 1 && delay < fade * Math.max(0, ratio - 1) + 4) || (ratio < 1 && delay > maxLag + 8)) {
                    int direction = ratio > 1 ? 1 : -1;
                    int lag = bestLag(direction);
                    oldDelay = delay;
                    delay += direction * lag;
                    fading = fade;
                }
                value = at(delay);
                if (fading > 0) {
                    float old = (float) fading / fade;
                    value = value * (1 - old) + at(Math.max(0, oldDelay)) * old;
                    fading--;
                }
            }
            if (robot) {
                value *= (float) Math.sin(phase) * 1.4f;
                phase = (phase + step) % (2 * Math.PI);
            }
            return value;
        }

        private float at(float back) {
            int whole = (int) Math.ceil(back);
            float part = whole - back;
            int index = write - 1 - whole + SIZE;
            return ring[index & MASK] * (1 - part) + ring[(index + 1) & MASK] * part;
        }

        private float score(int end, int lag, int direction, int every) {
            int shift = -direction * lag + SIZE;
            float product = 0;
            float energy = 1e-9f;
            for (int n = 0; n < window; n += every) {
                float a = ring[(end - n) & MASK];
                float b = ring[(end - n + shift) & MASK];
                product += a * b;
                energy += b * b;
            }
            return product / (float) Math.sqrt(energy);
        }

        private int bestLag(int direction) {
            int end = write - 1 - Math.round(delay) + SIZE;
            int best = maxLag;
            float top = score(end, best, direction, 4);
            for (int lag = minLag; lag < maxLag; lag += 4) {
                float value = score(end, lag, direction, 4);
                if (value > top) {
                    top = value;
                    best = lag;
                }
            }
            int around = best;
            top = score(end, best, direction, 2);
            for (int lag = Math.max(minLag, around - 3); lag <= Math.min(maxLag, around + 3); lag++) {
                float value = score(end, lag, direction, 2);
                if (value > top) {
                    top = value;
                    best = lag;
                }
            }
            return best;
        }
    }
}
