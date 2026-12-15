package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.parser.pojo.manifest.ModelManifest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * Public YSGP resource inventory. Its presentation order differs from both the
 * serialized payload and the order used by RawModelSource to derive identity.
 */
final class V3Summary {
    private record Row(String tag, String name, String digest) {
        int order() {
            return switch (tag) {
                case "model-main", "model", "sound" -> 0;
                case "model-arm", "function" -> 1;
                case "animation-controller", "controller" -> 3;
                case "texture" -> 4;
                default -> 2;
            };
        }
    }

    static final class Section {
        private final List<Row> rows = new ArrayList<>();

        void add(String tag, String name, String digest) {
            rows.add(new Row(tag, line(name), digest));
        }

        void append(StringBuilder text, String indent) {
            // Stable sort keeps declaration order within animation and texture groups.
            rows.sort(Comparator.comparingInt(Row::order));
            for (Row row : rows) {
                text.append(indent).append('<').append(row.tag).append("> ");
                if (!row.name.isEmpty()) text.append(row.name).append(' ');
                text.append(row.digest).append('\n');
            }
            text.append('\n');
        }
    }

    private record Entity(String id, Section assets) {}
    final Section player = new Section();
    final Section common = new Section();
    private final List<Entity> projectiles = new ArrayList<>();
    private final List<Entity> vehicles = new ArrayList<>();

    Section entity(boolean vehicle, List<String> matches) {
        var section = new Section();
        var entries = vehicle ? vehicles : projectiles;
        for (var id : matches) {
            var display = id.startsWith("minecraft:") ? id.substring("minecraft:".length()) : id;
            entries.add(new Entity(display, section));
        }
        // A historical replacement may have no match list. Still report its resources.
        if (matches.isEmpty()) entries.add(new Entity("", section));
        return section;
    }

    private static String line(String text) {
        return text == null ? "" : text.replaceAll("§.", "").replace('\r', ' ').replace('\n', ' ').strip();
    }

    private static void entities(StringBuilder s, String role, List<Entity> list) {
        for (var entity : list) {
            s.append('<').append(role).append("-model> ").append(line(entity.id)).append('\n');
            entity.assets.append(s, "    ");
        }
    }

    String build(ModelManifest manifest, String id, String random, long timestamp, int format) {
        var s = new StringBuilder("\n----------------------- [ Metadata ] -----------------------\n\n");
        var metadata = manifest.metadata;
        if (metadata != null) {
            s.append("<name> ").append(line(metadata.name)).append('\n');
            for (var author : metadata.authors) s.append("<author> ").append(line(author.name)).append('\n');
            s.append("<license> ").append(line(metadata.license.type)).append('\n');
        }
        s.append("<free> ").append(manifest.properties.free).append("\n<hash> ").append(id);
        if (metadata != null && metadata.tips != null && !metadata.tips.isBlank()) {
            s.append("\n\n------------------------- [ Tips ] -------------------------\n\n").append(metadata.tips);
        }
        s.append("\n\n------------------------ [ Export ] ------------------------\n\n");
        s.append("<rand> ").append(random).append("\n<time> ").append(timestamp);
        s.append("\n\n-------------------- [ Source SHA-256 ] --------------------\n\n<player-model> \n");
        player.append(s, "    ");
        entities(s, "projectile", projectiles);
        entities(s, "vehicle", vehicles);
        common.append(s, "");
        return s.append("-------------------- [ Codec Version ] --------------------\n\n")
            .append("<format> ").append(format).append("\n<crypto> 3\n\n")
            .append("------------------------------------------------------------\n\n").toString();
    }
}
