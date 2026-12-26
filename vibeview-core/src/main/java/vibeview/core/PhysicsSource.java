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
import java.util.Arrays;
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

    // ModelData.physics = 4 in the public asset schema. Scan only the top-level
    // fields, then rewind so the stock reader can decode the rest as usual.
    static PhysicsSource fromModel(ProtoSource source) throws IOException {
        return fromModel(source, true);
    }

    static PhysicsSource fromModel(ProtoSource source, boolean player) {
        try {
            var bytes = readCompiled(source);
            if (bytes != null && !player) throw badEntry();
            return bytes == null ? null : new PhysicsSource(null, Base64.getEncoder().encodeToString(bytes),
                null, null, null);
        } catch (IOException failure) {
            return new PhysicsSource(null, null, null, null, "物理配置读取失败 · " + failure.getMessage());
        }
    }

    private static final class InvalidPhysics extends IOException {
        InvalidPhysics(String message) { super(message); }
    }

    private static InvalidPhysics badEntry() {
        return new InvalidPhysics("MXC 物理定义仅支持 player 下唯一的 main 键");
    }

    // An old bare PhysicsModel starts with optional gravity, a vector of
    // fixed32 axes. An omitted axis can be provided by a program source.
    private static boolean gravity(byte[] bytes, int start, int length) {
        if (length % 5 != 0) return false;
        for (int i = start; i < start + length; i += 5)
            if (bytes[i] != 13 && bytes[i] != 21 && bytes[i] != 29) return false;
        return true;
    }

    private static boolean rigidBody(byte[] bytes, int start, int length) throws IOException {
        var body = ProtoSource.newInstance(bytes, start, length);
        for (int tag; (tag = body.readTag()) != 0;) {
            if (tag == 16) return Integer.compareUnsigned(body.readUInt32(), 2) <= 0;
            if (!body.skipField(tag)) break;
        }
        return false;
    }

    private static byte[] definition(byte[] bytes, int parts) throws IOException {
        var entry = ProtoSource.newInstance(bytes);
        int keys = 0, values = 0, start = 0, length = 0;
        boolean map = false, main = false, legacy = false;
        for (int tag; (tag = entry.readTag()) != 0;) {
            if (tag == 10 || tag == 18) {
                int n = entry.readRawVarint32();
                int pos = entry.getTotalBytesRead();
                if (n < 0 || n > bytes.length - pos) throw badEntry();
                entry.skipRawBytes(n);
                if (tag == 10) {
                    keys++;
                    map |= !gravity(bytes, pos, n);
                    main = n == 4 && "main".equals(new String(bytes, pos, n, StandardCharsets.UTF_8));
                } else if (values++ == 0) {
                    start = pos;
                    length = n;
                }
            } else {
                legacy |= tag == 26 || tag == 34 || tag == 42;
                if (!entry.skipField(tag)) throw badEntry();
            }
        }
        if (map) {
            if (parts != 1 || keys != 1 || !main || values != 1) throw badEntry();
            if (length > MAX_BYTES) throw new InvalidPhysics("物理配置长度超出限制");
            return Arrays.copyOfRange(bytes, start, start + length);
        }
        // A missing key is not evidence of the old format. Its first body
        // must contain the required mode varint, not another PhysicsModel.
        if (values > 0 && !rigidBody(bytes, start, length)) throw badEntry();
        if (keys == 0 && values == 0 && bytes.length != 0 && !legacy) throw badEntry();
        if (bytes.length > MAX_BYTES) throw new InvalidPhysics("物理配置长度超出限制");
        return bytes;
    }

    static byte[] readCompiled(ProtoSource source) throws IOException {
        int start = source.getTotalBytesRead();
        int parts = 0;
        byte[] bytes = null;
        ByteArrayOutputStream merged = null;
        try {
            for (int tag; (tag = source.readTag()) != 0;) {
                if (tag == (PhysicsMxcCompiler.FIELD << 3 | 2)) {
                    int length = source.readRawVarint32();
                    // Only legacy bare messages may span multiple instances.
                    // The map framing must fit even for a 10 MiB definition.
                    parts++;
                    int used = merged != null ? merged.size() : bytes == null ? 0 : bytes.length;
                    if (length < 0 || length > MAX_BYTES + 64 - used)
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
                if ((tag >>> 3) == PhysicsMxcCompiler.FIELD) throw badEntry();
                if (!source.skipField(tag)) break;
            }
            return bytes == null ? null : definition(merged == null ? bytes : merged.toByteArray(), parts);
        } finally {
            source.rewindTo(start);
        }
    }
}
