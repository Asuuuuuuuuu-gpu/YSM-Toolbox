package vibeview.core;

import com.elfmcys.quickbuf.ProtoSource;
import com.elfmcys.ysm.format.parser.PhysicsMxcCompiler;
import com.elfmcys.ysm.natives.NativeArchive;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Base64;

/** Retain Jolt input across the older snap2 normalization path. */
record PhysicsSource(String json, String compiled, Integer chains, Integer colliders, String error) {
    private static final int MAX_BYTES = PhysicsMxcCompiler.MAX_BYTES;

    private static String text(NativeArchive archive, String path) throws IOException {
        var data = archive.getFile(path);
        if (data == null) throw new IOException("缺少文件 " + path);
        var bytes = data.nio();
        if (bytes.remaining() > MAX_BYTES) throw new IOException("文件过大 " + path);
        return StandardCharsets.UTF_8.decode(bytes).toString().replaceFirst("^\uFEFF", "");
    }

    private static Integer count(JsonObject config, String key) {
        return config.has(key) && config.get(key).isJsonArray() ? config.getAsJsonArray(key).size() : 0;
    }

    static PhysicsSource fromArchive(Path file) {
        try (var archive = NativeArchive.open(file.toAbsolutePath().toString())) {
            if (!archive.hasFile("ysm.json")) return null;
            var player = JsonParser.parseString(text(archive, "ysm.json")).getAsJsonObject()
                .getAsJsonObject("files").getAsJsonObject("player");
            if (player == null || !player.has("physics") || player.get("physics").isJsonNull()) return null;
            var name = player.get("physics").getAsString().replace('\\','/').replaceFirst("^\\./","");
            var raw = text(archive, name);
            var config = JsonParser.parseString(raw).getAsJsonObject();
            return new PhysicsSource(raw, null, count(config,"chains"), count(config,"colliders"), null);
        } catch (IOException | RuntimeException e) {
            return new PhysicsSource(null, null, null, null, "物理配置读取失败 · " + e.getMessage());
        }
    }

    // ModelData.physics = 4 on experimental/jolt. Scan only the top-level
    // fields, then rewind so the stock reader can decode the rest as usual.
    static PhysicsSource fromModel(ProtoSource source) throws IOException {
        try {
            var bytes = readCompiled(source);
            return bytes == null ? null : new PhysicsSource(null, Base64.getEncoder().encodeToString(bytes),
                null, null, null);
        } catch (InvalidPhysics failure) {
            return new PhysicsSource(null, null, null, null, failure.getMessage());
        }
    }

    private static final class InvalidPhysics extends IOException {
        InvalidPhysics(String message) { super(message); }
    }

    static byte[] readCompiled(ProtoSource source) throws IOException {
        int start = source.getTotalBytesRead();
        byte[] bytes = null;
        ByteArrayOutputStream merged = null;
        try {
            for (int tag; (tag = source.readTag()) != 0;) {
                if (tag == (PhysicsMxcCompiler.FIELD << 3 | 2)) {
                    int length = source.readRawVarint32();
                    // An optional protobuf message can span multiple instances
                    // of the same tag. Concatenation has the same merge semantics
                    // as the upstream PhysicsModel builder.
                    int used = merged != null ? merged.size() : bytes == null ? 0 : bytes.length;
                    if (length < 0 || length > MAX_BYTES - used)
                        throw new InvalidPhysics("物理配置长度超出限制");
                    if (bytes != null && merged == null) {
                        merged = new ByteArrayOutputStream(used + length);
                        merged.writeBytes(bytes);
                    }
                    bytes = new byte[length];
                    source.readRawBytes(bytes, 0, length);
                    if (merged != null) merged.writeBytes(bytes);
                    continue;
                }
                if (!source.skipField(tag)) break;
            }
            return merged == null ? bytes : merged.toByteArray();
        } finally {
            source.rewindTo(start);
        }
    }
}
