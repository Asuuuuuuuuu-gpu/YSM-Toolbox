package com.elfmcys.ysm.format.parser;

import com.elfmcys.quickbuf.ProtoSink;
import com.elfmcys.quickbuf.ProtoSource;
import com.elfmcys.ysm.buffer.ArrayBuffer;
import com.elfmcys.ysm.buffer.BufferType;
import com.elfmcys.ysm.buffer.SharedBuffer;
import com.elfmcys.ysm.format.container.AssetContainerConstant;
import com.elfmcys.ysm.format.container.AssetContainerView;
import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.format.schema.model.ModelFileConstant;
import com.elfmcys.ysm.format.schema.model.ModelFileWriter;
import com.elfmcys.ysm.format.schema.model.ModelOriginVersion;
import com.elfmcys.ysm.format.schema.model.physics.PhysicsBindPose;
import com.elfmcys.ysm.format.vfs.Directory;
import com.elfmcys.ysm.model.catalog.builtin.BuiltinModelIndex;
import com.elfmcys.ysm.model.catalog.content.ManagedContainer;
import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.GeoModelProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.PhysicsModelProto;
import com.elfmcys.ysm.util.ProtoBytes;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Comparator;

/**
 * Bridge for snap2's ModelData schema. Keep the upstream source hash, full
 * player payload and all asset references. Only the player proto gains the
 * public physics["main"] entry, including its program sources.
 */
public final class PhysicsMxcCompiler {
    private PhysicsMxcCompiler() {}

    public static final int MAX_BYTES = 10 * 1024 * 1024;
    public static final int FIELD = 4;

    public record Result(RawCompileResult compiled, byte[] physics, int warnings) {}

    // Use the same domain, name and payload checks as catalog conversion.
    // Raw preview and v1/v2 verification still need their complete clip sets.
    private static BuiltinModelIndex defaults;

    private static synchronized BuiltinModelIndex defaultAnimations() throws IOException {
        if (defaults == null) {
            try (var in = PhysicsMxcCompiler.class.getResourceAsStream("/ysm-animations.json")) {
                if (in == null) throw new IOException("缺少 MXC 内置动画索引");
                defaults = BuiltinModelIndex.read(new InputStreamReader(in, StandardCharsets.UTF_8));
            }
        }
        return defaults;
    }

    public static Result compile(Path directory, Path staging) throws IOException {
        try (var vfs = new Directory(directory)) {
            var source = new RawModelSource(vfs);
            var path = physicsPath(source);
            if (path == null) {
                return new Result(ModelParser.compile(vfs, staging, defaultAnimations()), null, 0);
            }
            // The canonicalizer sorts its inputs by role and portable path.
            // Pre-reading this field gives snap2 the same source set as Jolt.
            String json;
            try {
                var raw = source.readFile(path, "physics", true).orElseThrow();
                if (raw.size() > MAX_BYTES) throw new IOException("物理文件过大 · " + path);
                json = RawModelSource.readUtf8(raw);
            } catch (IOException | UncheckedIOException | IllegalArgumentException e) {
                throw new IOException("读取物理配置失败 · " + path + " · " + e.getMessage(), e);
            }
            RawModelAssembler.Result base;
            try (var assembler = new RawModelAssembler(source, staging, false, defaultAnimations(), true)) {
                assembler.originVer(ModelOriginVersion.CURRENT_RELEASE);
                base = assembler.parse();
            }
            return writePlayer(base, json, path, staging);
        }
    }

    private static String physicsPath(RawModelSource source) throws IOException {
        if (!source.hasFile("ysm.json")) return null;
        var manifest = JsonParser.parseString(source.readText("ysm.json", "manifest", true).orElseThrow());
        if (!manifest.isJsonObject()) return null;
        var files = manifest.getAsJsonObject().getAsJsonObject("files");
        var player = files == null ? null : files.getAsJsonObject("player");
        if (player == null || !player.has("physics") || player.get("physics").isJsonNull()) return null;
        var path = player.get("physics");
        if (!path.isJsonPrimitive() || !path.getAsJsonPrimitive().isString() || path.getAsString().isBlank())
            throw new IOException("files.player.physics 需要有效的相对路径");
        return path.getAsString();
    }

    private static Result writePlayer(RawModelAssembler.Result base, String json, String name, Path staging)
        throws IOException {
        try (var checked = ManagedContainer.verifyFile(base.output()); var writer = new Writer()) {
            var view = checked.view();
            var file = view.getFileView();
            var source = new FileChunkDataSource(base.output());
            var player = view.getRenderTargets().stream().filter(t -> "player".equals(t.id())).findFirst()
                .orElseThrow(() -> new IOException("物理配置缺少 player 渲染目标"));
            int blob = player.descriptor().blobId();
            var original = file.readBlobPayload(() -> false, source, blob, BufferType.ARRAY);
            var model = ModelDataProto.parseFrom(ProtoSource.newInstance(original.nio()));
            var main = model.geoModels().get("main");
            if (main == null) throw new IOException("物理配置缺少 player/main 几何");
            var geo = GeoModelProto.parseFrom(ProtoBytes.copy(main));
            var pose = PhysicsBindPose.from(geo);
            var admitted = PhysicsCompiler.parse(name, json, pose, geo);
            var physics = admitted.definition();
            if (physics.getSerializedSize() > MAX_BYTES) throw new IOException("展开后物理定义超出限制");

            writer.setManifest(view.getManifest());
            String playerChunk = file.blobChunkInfo(blob).type();
            var chunks = file.getAssetView().getChunkTable().values().stream()
                .sorted(Comparator.comparingInt(AssetContainerView.ChunkInfo::offset)).toList();
            for (var chunk : chunks) {
                if (chunk.type().equals(AssetContainerConstant.VERIFICATION_CHUNK_TYPE)
                    || chunk.type().equals(ModelFileConstant.MANIFEST_CHUNK_NAME)) continue;
                if (chunk.type().equals(playerChunk)) {
                    writer.addPlayer(playerChunk, original.nio(), physics);
                } else {
                    writer.addStoredChunk(chunk, source.readStoredVerified(chunk, BufferType.ARRAY));
                }
            }
            var path = Files.createTempFile(staging, "player-", ".mxc");
            try (var out = Files.newByteChannel(path, StandardOpenOption.WRITE)) {
                writer.write(out);
            }
            return new Result(new RawCompileResult(base.modelHash(), path, base.diagnostics()),
                physics.toByteArray(), admitted.unanchoredMode2Bodies().size());
        } catch (IOException e) {
            throw new IOException("写入物理配置失败 · " + name + " · " + e.getMessage(), e);
        }
    }

    private static final class Writer extends ModelFileWriter {
        void addPlayer(String type, ByteBuffer player, PhysicsModelProto physics) throws IOException {
            // Preserve the original map order and any other unknown fields.
            int entrySize = ProtoSink.computeStringSize(1, "main") + ProtoSink.computeMessageSize(2, physics);
            int size = Math.addExact(player.remaining(),
                ProtoSink.computeTagSize(FIELD) + ProtoSink.computeUInt32SizeNoTag(entrySize) + entrySize);
            try (var storage = ArrayBuffer.allocateWithScope(size)) {
                var sink = ProtoSink.newInstance(storage.get().nio());
                sink.writeRawBytes(player);
                sink.writeTag(FIELD, 2);
                sink.writeUInt32NoTag(entrySize);
                sink.writeString(1, "main");
                sink.writeMessage(2, physics);
                sink.checkNoSpaceLeft();
                addRawChunk(type, SharedBuffer.adopt(storage.release()), 16);
            }
        }
    }
}
