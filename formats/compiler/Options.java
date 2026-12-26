package org.joml;

// The browser does not use JOML's JVM logging/number formatter. Match the
// default non-lookup trig and the non-FMA math used for desktop geometry.
public final class Options {
    public static final boolean DEBUG = false, FASTMATH = false, SIN_LOOKUP = false, USE_MATH_FMA = false;
    public static final int SIN_LOOKUP_BITS = 14;
    public static final java.text.NumberFormat NUMBER_FORMAT = null;
    private Options() {}
}
