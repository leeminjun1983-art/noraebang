package app.noraebang.trial;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class EffectsTest {
    private static final int RATE = 48_000;

    /** Something like a sung vowel at 180 Hz, as loud as asked for. */
    private static float[] sung(double seconds, double rms) {
        float[] sound = new float[(int) (RATE * seconds)];
        double[] phase = new double[15];
        double sum = 0;
        for (int i = 0; i < sound.length; i++) {
            double value = 0;
            for (int n = 1; n < 15; n++) {
                phase[n] += 2 * Math.PI * 180 * n * (1 + 0.01 * Math.sin(30.0 * i / RATE)) / RATE;
                value += Math.sin(phase[n]) / n;
            }
            sound[i] = (float) value;
            sum += value * value;
        }
        double now = Math.sqrt(sum / sound.length);
        for (int i = 0; i < sound.length; i++) sound[i] *= (float) (rms / now);
        return sound;
    }

    private static float[] through(Effects effects, float[] in) {
        float[] out = new float[in.length];
        for (int i = 0; i < in.length; i++) out[i] = effects.next(in[i]);
        return out;
    }

    private static double rms(float[] sound, double from, double to) {
        double sum = 0;
        int count = 0;
        for (int i = (int) (from * RATE); i < to * RATE; i++, count++) sum += sound[i] * sound[i];
        return Math.sqrt(sum / count);
    }

    private static Effects with(String echo, String tone) {
        Effects effects = new Effects(RATE);
        effects.set(echo, tone);
        through(effects, new float[RATE / 2]); // the change itself is over
        return effects;
    }

    @Test public void withoutEffectsTheVoiceIsUntouched() {
        float[] in = sung(1, 0.2);
        float[] out = through(with("off", "original"), in);
        for (int i = 0; i < in.length; i++) assertEquals(in[i], out[i], 0);
    }

    @Test public void theVoiceItselfIsNeverLateWithAnEcho() {
        float[] click = new float[RATE];
        click[100] = 0.5f;
        for (String echo : new String[] {"weak", "medium", "strong"}) {
            float[] out = through(with(echo, "original"), click);
            assertEquals(echo, 0.5f, out[100], 0.01f);
        }
    }

    @Test public void strongerSettingsRingLouderAndAllDieAway() {
        double before = 0;
        for (String echo : new String[] {"off", "weak", "medium", "strong"}) {
            float[] in = new float[RATE * 8];
            System.arraycopy(sung(2, 0.15), 0, in, 0, RATE * 2);
            float[] out = through(with(echo, "original"), in);
            double ringing = rms(out, 2.1, 2.5);
            System.out.println("TRIAL " + echo + " ringing " + ringing + " after 4 s " + rms(out, 6, 7));
            assertTrue(echo + " " + ringing, echo.equals("off") ? ringing == 0 : ringing > before * 1.3 && ringing > 0.005);
            assertTrue(rms(out, 6, 7) < 0.0002);
            before = ringing;
        }
    }

    @Test public void theHallsAreAboutAsLoudAsOnTheSite() {
        // Measured with the site's own code in a browser: 0.2 to 0.37 of the voice, and 0.5 to 1.9.
        for (double voice : new double[] {0.03, 0.1, 0.3}) {
            double soft = rms(through(with("hall", "original"), sung(6, voice)), 3, 6) / voice;
            double loud = rms(through(with("hallLoud", "original"), sung(6, voice)), 3, 6) / voice;
            System.out.println("TRIAL voice " + voice + " hall " + soft + " loud " + loud);
            assertTrue("hall " + soft, soft > 0.15 && soft < 0.5);
            assertTrue("loud hall " + loud, loud > 0.4 && loud < 2);
        }
    }

    @Test public void theHallHasNoHardBeginning() {
        float[] click = new float[RATE];
        click[0] = 0.8f;
        float[] out = through(with("hall", "original"), click);
        for (int i = 0; i < 0.02 * RATE; i++) assertTrue("at " + i, Math.abs(out[i]) < 0.02);
    }

    @Test public void nothingBreaksWhenItIsLoud() {
        for (String echo : new String[] {"off", "strong", "hallLoud"}) {
            for (float value : through(with(echo, "child"), sung(4, 0.45))) assertTrue(echo + " " + value, Math.abs(value) <= 1);
        }
    }

    @Test public void tonesChangeThePitch() {
        for (Object[] one : new Object[][] {{"high", 1.26}, {"low", 0.79}, {"child", 1.6}, {"giant", 0.63}}) {
            float[] out = through(with("off", (String) one[0]), sung(2, 0.2));
            double want = 180 * (double) one[1];
            double at = strength(out, want);
            assertTrue(one[0] + ": " + at, at > 3 * strength(out, want * 1.12) && at > 3 * strength(out, want * 0.88));
        }
    }

    private static double strength(float[] sound, double hz) {
        double re = 0;
        double im = 0;
        int from = RATE;
        int count = RATE / 4;
        for (int i = 0; i < count; i++) {
            double window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / count);
            re += sound[from + i] * window * Math.cos(2 * Math.PI * hz * i / RATE);
            im += sound[from + i] * window * Math.sin(2 * Math.PI * hz * i / RATE);
        }
        return Math.hypot(re, im);
    }

    @Test public void itIsQuickEnoughForThePhone() {
        Effects effects = with("strong", "child");
        float[] in = sung(10, 0.2);
        long from = System.nanoTime();
        through(effects, in);
        double share = (System.nanoTime() - from) / 1e9 / 10;
        System.out.println("TRIAL effects take " + share + " of the time");
        assertTrue("share " + share, share < 0.1);
    }
}
