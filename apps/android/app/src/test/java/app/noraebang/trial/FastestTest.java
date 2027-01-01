package app.noraebang.trial;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.Map;

public class FastestTest {
    private static String of(int element, int context, int direct, String now) {
        Map<String, Integer> ways = new LinkedHashMap<>();
        ways.put("element", element);
        ways.put("context", context);
        ways.put("direct", direct);
        return TvMic.fastest(ways, now);
    }

    @Test public void theFastestWayIsKept() {
        assertEquals("direct", of(348, 300, 240, "element"));
        assertEquals("context", of(348, 300, -1, "element"));
        assertEquals("element", of(200, 300, 400, "direct"));
    }

    @Test public void aFewMillisecondsChangeNothing() {
        assertEquals("element", of(348, 340, 345, "element"));
        assertEquals("direct", of(345, 400, 348, "direct"));
    }

    @Test public void whatIsNotHeardIsNotChosen() {
        assertEquals("context", of(-1, 400, -1, "element"));
        assertEquals("element", of(-1, -1, -1, "element"));
    }
}
