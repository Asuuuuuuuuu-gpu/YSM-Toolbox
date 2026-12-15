package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.buffer.NativeBuffer;
import com.elfmcys.ysm.format.parser.pojo.animation.AnimationFile;
import com.elfmcys.ysm.format.parser.pojo.controller.AnimationControllerFile;
import com.elfmcys.ysm.format.parser.pojo.manifest.ModelManifest;
import com.elfmcys.ysm.format.parser.pojo.manifest.models.ModelFiles;
import com.elfmcys.ysm.format.parser.pojo.manifest.models.PBRTextureSet;
import com.elfmcys.ysm.format.parser.pojo.manifest.models.ReplacedModelFiles;
import com.elfmcys.ysm.format.parser.pojo.model.GeoModel;
import com.elfmcys.ysm.format.schema.model.ModelOriginVersion;
import com.elfmcys.ysm.format.vfs.Directory;
import com.elfmcys.ysm.natives.image.Image;
import com.google.gson.Gson;
import com.google.gson.JsonParser;
import vibeview.core.v3.V3Envelope;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.HashSet;

/**
 * Source-only writer for YSGP v3 / inner 32. Kept in the parser package to reuse
 * snap2's VFS, manifest normalization, legacy layout inference and geometry builder.
 * Field order follows YesSteveModel-Native modules/legacy/src/v3/container/decoder.cc.
 */
public final class V3Writer {
    private static final int FORMAT = 32;
    // v3 stores a behavior level. 2.6.5 maps to 31, independently of format 32.
    private static final int DEFAULT_ORIGIN = ModelOriginVersion.fromModVersion("2.6.5");
    private static final SecureRandom RANDOM = new SecureRandom();
    private final V3Data out = new V3Data();
    private final V3ModelData models = new V3ModelData(out);
    private final RawModelSource source;
    private final ModelManifest manifest;
    private final Gson gson = new Gson();
    private final Gson animationGson;
    private final MessageDigest sha256;
    private final V3Summary summary = new V3Summary();

    private V3Writer(Directory directory) throws IOException {
        source = new RawModelSource(directory);
        manifest = source.hasFile("ysm.json")
            ? source.readJson("ysm.json", "manifest", gson, ModelManifest.class, true).orElseThrow()
            : LegacyManifestBuilder.build(source, gson);
        manifest.normalize();
        animationGson = AnimationFile.createGson(manifest.properties.mergeMultilineExpr);
        try {
            sha256 = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String write(Path directory, Path output) throws IOException {
        try (var files = new Directory(directory)) {
            return new V3Writer(files).encode(output);
        }
    }

    private String encode(Path output) throws IOException {
        out.fixed(FORMAT);
        common();
        var files = manifest.files;
        out.count(files.vehicles.list.size());
        for (var item : files.vehicles.list) replacement(item, true);
        out.count(files.projectiles.list.size() + (files.arrow == null ? 0 : 1));
        for (var item : files.projectiles.list) replacement(item, false);
        if (files.arrow != null) replacement(files.arrow, false);
        out.flag(true);
        player();

        // A v3 ID has only 128 bits. Include all source assets, even the author
        // images read below, and exclude the export timestamp and random value.
        out.string("0".repeat(32));
        int idOffset = out.payload().limit() - 32;
        info();
        String id = HexFormat.of().formatHex(source.aggregateHash(), 0, 16);
        String random = HexFormat.of().toHexDigits(RANDOM.nextLong());
        long now = Instant.now().getEpochSecond();
        out.flag(true);
        out.string(random);
        out.count(now);
        out.string("YSM Toolbox");
        out.string("");
        var payload = out.payload();
        payload.put(idOffset, id.getBytes(StandardCharsets.US_ASCII));
        V3Envelope.write(output, summary.build(manifest, id, random, now, FORMAT), payload);
        return "hash:" + id + "0".repeat(32);
    }

    private static boolean present(String path) { return path != null && !path.isBlank(); }

    private static String name(String path) {
        String base = path.substring(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
        return base.lastIndexOf('.') < 0 ? base : base.substring(0, base.lastIndexOf('.'));
    }

    // The VFS lends the buffer until the next read. Consume it immediately.
    private NativeBuffer asset(String path, String role, V3Summary.Section section, String tag, String label) throws IOException {
        var file = source.readFile(path, role, true).orElseThrow();
        sha256.update(file.nio());
        // The historical asset digest is the same 64 hex digits in the payload and summary.
        String hash = HexFormat.of().formatHex(sha256.digest());
        out.string(hash);
        section.add(tag, label, hash);
        return file;
    }

    private Map<String, String> files(String path, String extension) throws IOException {
        var paths = new LinkedHashMap<String, String>();
        source.collectFileNames(path, extension, true, paths::put);
        out.count(paths.size());
        return paths;
    }

    static String soundFolder(ModelFiles f) {
        String sounds = present(f.soundPath) ? f.soundPath : f.player.soundPath;
        return present(sounds) ? sounds : "sounds";
    }

    private void common() throws IOException {
        var f = manifest.files;
        for (var entry : files(soundFolder(f), "").entrySet()) {
            out.string(entry.getKey());
            var sound = asset(entry.getValue(), "sound", summary.common, "sound", entry.getKey());
            if (sound.size() > ExportCompatibility.V3_SOUND_LIMIT) throw new IOException("YSM v3 音效超过 4 MiB，" + entry.getKey());
            out.bytes(sound.nio());
        }
        var names = new HashSet<String>();
        for (var entry : files(present(f.functionPath) ? f.functionPath : "functions", ".molang").entrySet()) {
            var key = entry.getKey().toLowerCase(Locale.ROOT);
            if (!names.add(key)) throw new IOException("YSM v3 函数名忽略大小写后重复，" + key);
            out.string(key);
            out.string(RawModelSource.readUtf8(asset(entry.getValue(), "function", summary.common, "function", key)));
        }
        for (var entry : files(present(f.languagePath) ? f.languagePath : "lang", ".json").entrySet()) {
            out.string(entry.getKey());
            var values = new LinkedHashMap<String, String>();
            var json = JsonParser.parseString(RawModelSource.readUtf8(asset(entry.getValue(), "language", summary.common, "language", entry.getKey())));
            for (var pair : json.getAsJsonObject().entrySet()) {
                var v = pair.getValue();
                if (v.isJsonPrimitive() && v.getAsJsonPrimitive().isString()) values.put(pair.getKey(), v.getAsString());
            }
            out.map(values);
        }
    }

    private void geometry(String path, V3Summary.Section section, String tag) throws IOException {
        var raw = gson.fromJson(RawModelSource.readUtf8(asset(path, "model", section, tag, "")), GeoModel.class);
        var built = GeoBuilder.build(raw);
        if (tag.equals("model-main")) {
            var p = manifest.properties;
            if (p.heightScale == 0.7f) p.heightScale = built.heightScale;
            if (p.widthScale == 0.7f) p.widthScale = built.widthScale;
        }
        models.geometry(raw, built);
    }

    private void animation(String path, V3Summary.Section section, String tag) throws IOException {
        var raw = JsonParser.parseString(RawModelSource.readUtf8(asset(path, "animation", section, tag, "")));
        models.animation(animationGson.fromJson(raw, AnimationFile.class), raw);
    }

    private void controller(String path, V3Summary.Section section) throws IOException {
        var raw = gson.fromJson(RawModelSource.readUtf8(asset(path, "controller", section,
            section == summary.player ? "animation-controller" : "controller", section == summary.player ? name(path) : "")), AnimationControllerFile.class);
        models.controllers(raw, manifest.properties.mergeMultilineExpr);
    }

    private void replacement(ReplacedModelFiles item, boolean vehicle) throws IOException {
        var section = summary.entity(vehicle, item.match);
        if (out.flag(present(item.animation))) animation(item.animation, section, "animation");
        if (out.flag(present(item.controller))) controller(item.controller, section);
        texture(item.texture, section, "");
        geometry(item.model, section, "model");
        out.strings(item.match);
    }

    static String groupName(String key) {
        return switch (key) {
            case "fp.arm" -> "fp_arm";
            case "iss" -> "irons_spell_books";
            default -> key;
        };
    }

    static int groupId(String group) {
        return switch (group) {
            case "main" -> 1;
            case "arm" -> 2;
            case "extra" -> 3;
            case "tac" -> 4;
            case "carryon" -> 6;
            case "parcool" -> 7;
            case "swem" -> 8;
            case "slashblade" -> 9;
            case "tlm" -> 10;
            case "fp_arm" -> 11;
            case "immersive_melodies" -> 12;
            case "irons_spell_books" -> 13;
            default -> 0;
        };
    }

    // The 2.6.5 writer places SlashBlade immediately after main, before arm.
    private static int groupOrder(String key) {
        int id = groupId(groupName(key));
        return id == 1 ? 0 : id == 9 ? 1 : id;
    }

    private void player() throws IOException {
        var player = manifest.files.player;
        out.count(player.animation.size());
        var groups = player.animation.entrySet().stream()
            .sorted(Comparator.comparingInt(a -> groupOrder(a.getKey()))).toList();
        for (var a : groups) {
            var group = groupName(a.getKey());
            int id = groupId(group);
            if (id == 0) throw new IOException("YSM v3 不支持动画组 " + a.getKey());
            out.count(id);
            animation(a.getValue(), summary.player, "animation-" + group);
        }
        out.count(player.animationControllers.size());
        for (var path : player.animationControllers) {
            out.string(name(path));
            controller(path, summary.player);
        }
        out.count(player.texture.size());
        for (var texture : player.texture) {
            String key = name(texture.uv);
            if (!present(manifest.properties.defaultTexture)) manifest.properties.defaultTexture = key;
            out.string(key);
            texture(texture, summary.player, key);
        }
        out.count(player.model.size());
        for (var model : player.model.entrySet()) {
            out.count(switch (model.getKey()) {
                case "main" -> 1;
                case "arm" -> 2;
                default -> throw new IOException("YSM v3 不支持玩家模型类型 " + model.getKey());
            });
            geometry(model.getValue(), summary.player, "model-" + model.getKey());
        }
    }

    private void texture(PBRTextureSet t, V3Summary.Section section, String name) throws IOException {
        image(asset(t.uv, "texture", section, "texture", name));
        out.count((present(t.normal) ? 1 : 0) + (present(t.specular) ? 1 : 0));
        if (present(t.normal)) {
            out.count(1);
            image(asset(t.normal, "normal", section, "texture", name + "/normal"));
        }
        if (present(t.specular)) {
            out.count(2);
            image(asset(t.specular, "specular", section, "texture", name + "/specular"));
        }
    }

    private void image(NativeBuffer file) throws IOException {
        try (var image = Image.probeStatic(file)) {
            int encoding = switch (image.format()) {
                case PNG -> 2;
                case JPEG -> 3;
                case WEBP -> 4;
                case AVIF -> 5;
                default -> 1;
            };
            if (encoding == 1) {
                try (var pixels = image.decodeToBuffer()) { out.bytes(pixels.nio()); }
            } else out.bytes(file.nio());
            out.count(image.width());
            out.count(image.height());
            out.count(encoding);
            out.count(1);
        }
    }

    private void images(Map<String, String> images) throws IOException {
        out.count(images.size());
        for (var entry : images.entrySet()) {
            out.string(entry.getKey());
            image(source.readFile(entry.getValue(), "image", true).orElseThrow());
        }
    }

    private void info() throws IOException {
        var m = manifest.metadata;
        var avatars = new LinkedHashMap<String, String>();
        if (out.flag(m != null)) {
            out.string(m.name);
            out.string(m.tips);
            out.string(m.license.type);
            out.string(m.license.desc);
            out.count(m.authors.size());
            for (var author : m.authors) {
                out.string(author.name);
                out.string(author.role);
                out.map(author.contact);
                out.string(author.comment);
                if (present(author.avatar)) avatars.put(author.name, author.avatar);
            }
            out.map(m.link);
        }
        var p = manifest.properties;
        out.number(p.heightScale);
        out.number(p.widthScale);
        out.map(p.extraAnimation);
        out.count(p.extraAnimationButtons.size());
        for (var button : p.extraAnimationButtons) {
            out.string(button.id);
            out.string(button.name);
            out.string(button.sound);
            out.count(button.configForms.size());
            for (var form : button.configForms) {
                out.string(form.type);
                out.string(form.title);
                out.string(form.description);
                out.string(form.value);
                out.number(form.step);
                out.number(form.min);
                out.number(form.max);
                out.map(form.labels);
            }
        }
        out.count(p.extraAnimationClassify.size());
        for (var group : p.extraAnimationClassify) {
            out.string(group.id);
            out.map(group.extraAnimation);
        }
        out.string(p.defaultTexture);
        out.string(p.previewAnimation);
        out.flag(p.free);
        out.flag(p.renderLayersFirst);
        out.flag(p.forceCulling);
        out.flag(p.disablePreviewRotation);
        out.flag(p.guiNoLighting);
        out.flag(p.mergeMultilineExpr);
        out.string(p.guiForeground);
        out.string(p.guiBackground);
        images(avatars);
        var gui = new LinkedHashMap<String, String>();
        if (present(p.guiForeground)) gui.put("gui_foreground", p.guiForeground);
        if (present(p.guiBackground)) gui.put("gui_background", p.guiBackground);
        if (present(p.thumbnail)) gui.put("thumb-button", p.thumbnail);
        if (present(p.icon)) gui.put("thumb-icon", p.icon);
        images(gui);
        out.count(present(p.originVer) ? ModelOriginVersion.fromModVersion(p.originVer) : DEFAULT_ORIGIN);
    }
}
