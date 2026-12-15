// Worker adapter for YesSteveModel's MolangNames. Java's MessageDigest
// needs a JVM provider. The web compiler delegates SHA-256 to @noble/hashes.
package com.elfmcys.ysm.expression.frontend;

import java.util.Locale;
import java.util.regex.Pattern;
import org.teavm.jso.JSFunctor;
import org.teavm.jso.JSObject;

public final class MolangNames {
    @JSFunctor
    public interface Digest extends JSObject { String sha256(String text); }

    private static Digest digest;
    private static final Pattern NAME = Pattern.compile("[a-z_][a-z0-9_]*");

    private MolangNames() {}
    public static void install(Digest impl) { digest = impl; }

    public static String identifier(String input) {
        var name = input.toLowerCase(Locale.ROOT);
        if (NAME.matcher(name).matches()) return name;
        throw new IllegalArgumentException("Invalid Molang identifier: " + input);
    }

    private static String symbol(String input) {
        var name = input.toLowerCase(Locale.ROOT);
        return NAME.matcher(name).matches() ? name : "f_" + digest.sha256(name);
    }

    public static String userFunctionSymbol(String input) {
        return "ysm.user-function:" + symbol(input);
    }

    public static String borrowedUserFunctionSymbol(String input) {
        return "ysm.borrowed-user-function:" + symbol(input);
    }
}
