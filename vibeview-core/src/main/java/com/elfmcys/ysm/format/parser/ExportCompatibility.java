package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.media.SupportedAudioProbe;
import com.elfmcys.ysm.format.parser.pojo.manifest.ModelManifest;
import com.elfmcys.ysm.format.vfs.Directory;
import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.DataOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Shared by the read-only inspection and the final write. Only document
 * format losses here. A missing asset, bad physics or invalid JSON is still
 * a normal error, never an instruction to discard content.
 */
public final class ExportCompatibility {
    private static final Gson GSON = new Gson();
    public static final int V3_SOUND_LIMIT = 4 * 1024 * 1024;
    private static final Set<String> MXC_GROUPS = Set.of(RawModelAssembler.PLAYER_MAIN_ANIMATION_TYPES);
    private static final List<String> TIME_FIELDS = List.of("anim_time_update", "start_delay", "loop_delay");
    private static final Pattern AUDIO = Pattern.compile("\\.(ogg|opus|wav|mp3|flac)$", Pattern.CASE_INSENSITIVE);

    public record Issue(String code, String path, String name, String field) {}
    public record Plan(List<Issue> issues, String confirmation) {}
    public record Report(Plan mxc, Plan v3) {}

    private final List<Issue> mxc = new ArrayList<>();
    private final List<Issue> v3 = new ArrayList<>();
    private final Map<String, Integer> animations = new LinkedHashMap<>();
    private static final int MXC = 1, V3 = 2;
    private ExportCompatibility() {}

    public static Report inspect(Path directory) throws IOException {
        var check = new ExportCompatibility();
        try (var files = new Directory(directory)) {
            check.read(new RawModelSource(files));
        }
        byte[] hash = check.v3.isEmpty() && check.mxc.isEmpty() ? null : sourceHash(directory);
        return new Report(plan("mxc", check.mxc, hash), plan("ysm-v3", check.v3, hash));
    }

    private void read(RawModelSource source) throws IOException {
        ModelManifest manifest;
        if (source.hasFile("ysm.json")) {
            var tree = JsonParser.parseString(source.readText("ysm.json", "manifest", true).orElseThrow()).getAsJsonObject();
            manifest = GSON.fromJson(tree, ModelManifest.class);
            var files = tree.getAsJsonObject("files");
            var player = files == null ? null : files.getAsJsonObject("player");
            if (player != null && player.has("physics") && !player.get("physics").isJsonNull()) {
                var path = player.get("physics");
                if (!path.isJsonPrimitive() || !path.getAsJsonPrimitive().isString() || path.getAsString().isBlank())
                    throw new IOException("files.player.physics 需要有效的相对路径");
                v3.add(new Issue("physics", path.getAsString(), "", "files.player.physics"));
                try {
                    var physics = source.readFile(path.getAsString(), "physics", true).orElseThrow();
                    if (physics.size() > PhysicsMxcCompiler.MAX_BYTES)
                        mxc.add(new Issue("physicsSize", path.getAsString(), "", "files.player.physics"));
                } catch (IOException | UncheckedIOException | IllegalArgumentException e) {
                    throw new IOException("无法读取清单引用的物理配置 · " + path.getAsString(), e);
                }
            }
            var id = manifest.declaredModelId();
            if (id != null) v3.add(new Issue("identity", "ysm.json", id.toString(), "owner / name / version"));
        } else {
            manifest = LegacyManifestBuilder.build(source, GSON);
        }
        manifest.normalize();
        var files = manifest.files;
        var player = files.player;
        for (var entry : player.model.entrySet()) {
            if ("main".equals(entry.getKey()) || "arm".equals(entry.getKey())) continue;
            var issue = new Issue("geometry", entry.getValue(), entry.getKey(), "files.player.model");
            mxc.add(issue);
            v3.add(issue);
        }
        for (var entry : player.animation.entrySet()) {
            String group = entry.getKey(), path = entry.getValue();
            var issue = new Issue("group", path, group, "files.player.animation");
            boolean keepMxc = MXC_GROUPS.contains(group);
            if (!keepMxc) mxc.add(issue);
            var canonical = V3Writer.groupName(group);
            boolean keepV3 = V3Writer.groupId(canonical) != 0
                && (group.equals(canonical) || !player.animation.containsKey(canonical));
            if (!keepV3) v3.add(issue);
            register(path, (keepMxc ? MXC : 0) | (keepV3 ? V3 : 0));
        }
        for (var item : files.vehicles.list) register(item.animation, MXC | V3);
        for (var item : files.projectiles.list) register(item.animation, MXC | V3);
        if (files.arrow != null) register(files.arrow.animation, MXC | V3);
        for (var entry : animations.entrySet()) {
            String path = entry.getKey();
            String text;
            try {
                text = source.readText(path, "animation", true).orElseThrow();
            } catch (IOException | UncheckedIOException | IllegalArgumentException e) {
                throw new IOException("无法读取清单引用的动画 · " + path, e);
            }
            var root = JsonParser.parseString(text);
            if (!root.isJsonObject()) continue;
            var actions = root.getAsJsonObject().get("animations");
            if (actions == null || !actions.isJsonObject()) continue;
            for (var action : actions.getAsJsonObject().entrySet()) {
                if (!action.getValue().isJsonObject()) continue;
                var value = action.getValue().getAsJsonObject();
                for (var field : TIME_FIELDS) {
                    var prop = value.get(field);
                    if (prop == null || !prop.isJsonPrimitive() || prop.getAsJsonPrimitive().isBoolean()) continue;
                    var issue = new Issue("animation", path, action.getKey(), field);
                    if ((entry.getValue() & MXC) != 0) mxc.add(issue);
                    if ((entry.getValue() & V3) != 0 && "anim_time_update".equals(field)) v3.add(issue);
                }
                var override = value.get("override_previous_animation");
                if ((entry.getValue() & MXC) != 0 && override != null && override.isJsonPrimitive()
                    && override.getAsJsonPrimitive().isBoolean()) {
                    mxc.add(new Issue("animation", path, action.getKey(), "override_previous_animation"));
                }
            }
        }
        var sounds = new ArrayList<Map.Entry<String, String>>();
        source.collectFileNames(V3Writer.soundFolder(files), "", true, (name, path) -> sounds.add(Map.entry(name, path)));
        for (var entry : sounds) {
            var file = source.readFile(entry.getValue(), "sound", true).orElseThrow();
            // The source viewer can play e.g. WAV directly. The two compiled
            // formats require supported Ogg media. Corrupt supported streams
            // remain a validation error. Ignore readmes in the sound tree.
            Issue unknown = null;
            if (AUDIO.matcher(entry.getValue()).find()
                && SupportedAudioProbe.inspect(file.nio()).disposition() == SupportedAudioProbe.Disposition.UNKNOWN) {
                unknown = new Issue("audioFormat", entry.getValue(), entry.getKey(), "Ogg Opus / Vorbis");
                mxc.add(unknown);
            }
            if (file.size() > V3_SOUND_LIMIT) {
                v3.add(new Issue("sound", entry.getValue(), entry.getKey(), "4 MiB"));
            } else if (unknown != null) v3.add(unknown);
        }
    }

    private void register(String path, int formats) {
        if (formats != 0 && path != null && !path.isBlank()) animations.merge(path, formats, (a, b) -> a | b);
    }

    // Bind a confirmation to all source bytes, the exact losses and the
    // selected format. ZIP timestamps and a generated preview are not inputs.
    private static Plan plan(String format, List<Issue> issues, byte[] hash) {
        if (issues.isEmpty()) return new Plan(List.of(), "");
        var digest = sha256();
        digest.update(hash);
        digest.update(format.getBytes(StandardCharsets.UTF_8));
        digest.update(GSON.toJson(issues).getBytes(StandardCharsets.UTF_8));
        return new Plan(List.copyOf(issues), HexFormat.of().formatHex(digest.digest()));
    }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    private static byte[] sourceHash(Path root) throws IOException {
        var digest = sha256();
        try (var files = Files.walk(root);
             var out = new DataOutputStream(new DigestOutputStream(OutputStream.nullOutputStream(), digest))) {
            for (var file : files.filter(Files::isRegularFile).sorted().toList()) {
                out.writeUTF(root.relativize(file).toString().replace('\\', '/'));
                out.writeLong(Files.size(file));
                Files.copy(file, out);
            }
        }
        return digest.digest();
    }

    /**
     * Materialize only a private export copy. Paths and fields come from the
     * server's freshly computed plan, never from the client's confirmation.
     */
    public static Path copyWithout(Path source, Path destination, Plan plan) throws IOException {
        var changes = new LinkedHashMap<Path, List<Issue>>();
        for (var issue : plan.issues()) {
            String path = switch (issue.code()) {
                case "animation", "sound", "audioFormat" -> issue.path();
                case "physics", "physicsSize", "identity", "geometry", "group" -> "ysm.json";
                default -> throw new IOException("无法处理的导出差异");
            };
            var file = source.resolve(path).normalize();
            if (!file.startsWith(source) || !Files.isRegularFile(file))
                throw new IOException("无法定位要舍弃的内容 · " + path);
            changes.computeIfAbsent(file, ignored -> new ArrayList<>()).add(issue);
        }
        Files.createDirectory(destination);
        try (var paths = Files.walk(source)) {
            for (var input : paths.filter(Files::isRegularFile).toList()) {
                var output = destination.resolve(source.relativize(input));
                var edits = changes.remove(input);
                Files.createDirectories(output.getParent());
                if (edits == null) {
                    Files.copy(input, output);
                    continue;
                }
                if (edits.size() == 1 && (edits.get(0).code().equals("sound") || edits.get(0).code().equals("audioFormat"))) continue;
                var root = JsonParser.parseString(Files.readString(input)).getAsJsonObject();
                for (var edit : edits) remove(root, edit);
                Files.writeString(output, root.toString(), StandardCharsets.UTF_8,
                    java.nio.file.StandardOpenOption.CREATE_NEW);
            }
        }
        if (!changes.isEmpty()) throw new IOException("导出内容已变化，请重新检查");
        return destination;
    }

    private static void remove(JsonObject root, Issue issue) throws IOException {
        switch (issue.code()) {
            case "animation" -> root.getAsJsonObject("animations").getAsJsonObject(issue.name()).remove(issue.field());
            case "identity" -> {
                root.remove("owner");
                root.remove("name");
                root.remove("version");
            }
            case "geometry", "group", "physics", "physicsSize" -> {
                var player = root.getAsJsonObject("files").getAsJsonObject("player");
                if (issue.code().equals("physics") || issue.code().equals("physicsSize")) player.remove("physics");
                else player.getAsJsonObject(issue.code().equals("group") ? "animation" : "model").remove(issue.name());
            }
            default -> throw new IOException("无法单独舍弃该资源 · " + issue.path());
        }
    }
}
