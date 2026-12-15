package net.minecraft.util;

/** The snap2 AssetContainerWriter uses this 1.20.1 runtime name for its null-or-empty encoding check. */
public final class StringUtil {
    private StringUtil() {}

    public static boolean m_14408_(String value) {
        return value == null || value.isEmpty();
    }
}
