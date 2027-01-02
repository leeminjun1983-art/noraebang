package app.noraebang.trial;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.Random;

public class TonesTest {
    private static float[] room(int rate, int delayMs, float loud, float noise) {
        float[] played = Tones.track(rate);
        float[] heard = new float[played.length];
        Random random = new Random(7);
        int late = rate * delayMs / 1000;
        for (int i = 0; i < heard.length; i++) heard[i] = (i >= late ? played[i - late] * loud : 0) + (float) random.nextGaussian() * noise;
        return heard;
    }

    @Test public void findsShortAndLongDelaysInNoise() {
        for (int rate : new int[] {44_100, 48_000}) for (int ms : new int[] {12, 95, 310, 850, 1_150}) assertEquals(ms, Tones.delayMs(room(rate, ms, 0.05f, 0.02f), rate), 2);
    }

    @Test public void saysSoWhenNothingWasHeard() {
        assertEquals(-1, Tones.delayMs(room(48_000, 200, 0f, 0.05f), 48_000));
        assertEquals(-1, Tones.delayMs(new float[Tones.track(48_000).length], 48_000));
    }
}
