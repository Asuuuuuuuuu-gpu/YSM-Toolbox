package org.joml;

// JOML normally discovers this flag by reflection. Match the JVM default
// (joml.useMathFma is disabled) without loading Java reflection in the worker.
public final class Runtime {
    public static final boolean HAS_Math_fma = false;
}
