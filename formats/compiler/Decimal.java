package vibeview.web;

import org.teavm.jso.JSBody;

/** Numeric operations used in both isolated TeaVM entry points. */
public final class Decimal {
    private Decimal() {}

    @JSBody(params = {"text","precise"}, script = "return precise ? Number(text) : Math.fround(Number(text));")
    public static native double decimal(String text, boolean precise);

    @JSBody(params = "value", script = "return Math.fround(value);")
    public static native float roundFloat(float value);

    // TeaVM's Float.parseFloat can differ by one ULP. A changed byte would
    // also change the hash of a built-in animation.
    public static float parseFloat(String text) {
        double n = decimal(text, false);
        return Double.isFinite(n) && !text.isBlank() ? (float)n : Float.parseFloat(text);
    }
}
