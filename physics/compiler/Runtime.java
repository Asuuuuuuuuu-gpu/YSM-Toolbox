package org.joml;

// JOML normally discovers this flag by reflection. Match the JVM default
// (joml.useMathFma is disabled) without loading Java reflection in the worker.
public final class Runtime {
    public static final boolean HAS_Math_fma = false;
    // Vector3d diagnostics use these methods even with joml.format=false.
    public static String format(double value, java.text.NumberFormat ignored) { return Double.toString(value); }
    public static String formatNumbers(String text) { return text; }
}
