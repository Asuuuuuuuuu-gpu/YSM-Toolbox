package vibeview.core;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Optional artwork next to the bundled web assets. No recursive library scan. */
final class Portraits {
    private static final Pattern PARTS = Pattern.compile("(?<=\\d)(?=\\D)|(?<=\\D)(?=\\d)");

    static List<String> names(Path directory) {
        if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) return List.of();
        try {
            // Also reject Windows junctions resolving to a different directory.
            if (!directory.toRealPath().equals(directory)) return List.of();
            try (var files = Files.list(directory)) {
                return files.filter(file -> mimeType(file) != null && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS))
                    .map(file -> file.getFileName().toString())
                    .sorted(Portraits::compareNames).toList();
            }
        } catch (IOException | UncheckedIOException inaccessible) {
            return List.of();
        }
    }

    static String mimeType(Path file) {
        var name = file.getFileName().toString();
        int dot = name.lastIndexOf('.');
        if (dot <= 0) return null;
        return switch (name.substring(dot + 1).toLowerCase(Locale.ROOT)) {
            case "png" -> "image/png";
            case "jpg", "jpeg" -> "image/jpeg";
            case "webp" -> "image/webp";
            default -> null;
        };
    }

    private static int compareNames(String left, String right) {
        var a = PARTS.split(left);
        var b = PARTS.split(right);
        for (int i = 0; i < Math.min(a.length, b.length); i++) {
            String x = a[i], y = b[i];
            int order = x.charAt(0) >= '0' && x.charAt(0) <= '9' && y.charAt(0) >= '0' && y.charAt(0) <= '9'
                ? new BigInteger(x).compareTo(new BigInteger(y)) : x.compareToIgnoreCase(y);
            if (order != 0) return order;
        }
        return a.length == b.length ? left.compareTo(right) : Integer.compare(a.length,b.length);
    }
}
