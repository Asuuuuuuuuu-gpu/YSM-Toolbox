package vibeview.core;

import com.elfmcys.ysm.model.catalog.builtin.BuiltinModelIndex;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import com.elfmcys.ysm.format.parser.ModelParser;
import com.elfmcys.ysm.format.schema.file.AssetFileConstant;
import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.format.schema.model.ModelFileView;
import com.elfmcys.ysm.format.vfs.Directory;
import com.elfmcys.ysm.model.catalog.content.ManagedContainer;
import com.elfmcys.ysm.natives.NativeRuntime;
import com.elfmcys.ysm.proto.mixel.manifest.ManifestProto;
import com.elfmcys.ysm.proto.mixel.manifest.info.InfoProto;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;

/**
 * Run in two isolated classpaths. The first process uses the normal snap2
 * installation. Only the child process uses the pinned upstream parser.
 */
public final class MxcReferenceCheck {
    public static void main(String[] args) throws Exception {
        NativeRuntime.load(Path.of(args[0]).toRealPath().toString());
        NativeRuntime.initialize(new NativeRuntime.JavaConfig(4));
        if (args.length == 4) {
            compare(Path.of(args[1]), Path.of(args[2]), Path.of(args[3]));
            return;
        }
        try (var workspace = new ModelWorkspace()) {
            var directory = ModelExportCheck.stageSample(workspace, Path.of(args[1]));
            var exported = ModelExport.write(directory, workspace.root, ModelFormat.MXC);
            var reference = Files.createDirectory(workspace.root.resolve("upstream"));
            var child = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java.exe").toString(),
                "-Dfile.encoding=UTF-8", "-cp", args[2] + ";" + System.getProperty("java.class.path"),
                MxcReferenceCheck.class.getName(), args[0], directory.toString(), reference.toString(),
                exported.file().toString()).inheritIO().start();
            if (child.waitFor() != 0) throw new AssertionError("Upstream comparison failed");
        }
    }

    private static void compare(Path directory, Path staging, Path exported) throws Exception {
        try (var source = new Directory(directory);
             var index = MxcReferenceCheck.class.getResourceAsStream("/ysm-animations.json")) {
            // Match the shipping exporter's standard animation filter.
            var raw = ModelParser.compile(source, staging,
                BuiltinModelIndex.read(new InputStreamReader(index, StandardCharsets.UTF_8)));
            System.out.println("Upstream diagnostics: " + raw.diagnostics());
            try (var expected = ManagedContainer.verifyFile(raw.stagedContainer());
                 var actual = ManagedContainer.verifyFile(exported)) {
                if (!expected.modelId().equals(actual.modelId())) throw new AssertionError("Model identity changed");
                var reference = expected.view();
                var output = actual.view();
                if (!Arrays.equals(content(reference), content(output))) throw new AssertionError("Manifest changed");
                var hashes = blobs(reference);
                if (hashes.isEmpty() || !hashes.equals(blobs(output))) throw new AssertionError("Blob hashes differ");
                var original = new FileChunkDataSource(raw.stagedContainer());
                var written = new FileChunkDataSource(exported);
                int physicsBytes = 0;
                for (var target : output.getRenderTargets()) {
                    var model = target.readDefinition(() -> false, written);
                    var baseline = reference.getRenderTargets().stream().filter(t -> t.id().equals(target.id()))
                        .findFirst().orElseThrow().readDefinition(() -> false, original);
                    if (!Arrays.equals(model.toByteArray(), baseline.toByteArray()))
                        throw new AssertionError("ModelData mismatch: " + target.id());
                    if ("player".equals(target.id())) {
                        if (!model.hasPhysics() || !baseline.hasPhysics()) throw new AssertionError("Physics missing");
                        var payload = model.physicsUnsafe().toByteArray();
                        if (!Arrays.equals(payload, baseline.physicsUnsafe().toByteArray()))
                            throw new AssertionError("Physics field differs");
                        physicsBytes = payload.length;
                    }
                }
                if (physicsBytes == 0) throw new AssertionError("Empty physics sample");
                System.out.printf("Upstream match: %s, manifest, %d blobs, %d targets, %d bytes of physics%n",
                    actual.modelId(), hashes.size(), output.getRenderTargets().size(), physicsBytes);
            }
        }
    }

    // A portable export adds a timestamp and may supply a generated thumbnail.
    private static byte[] content(ModelFileView view) {
        var manifest = view.getManifest();
        var info = InfoProto.newBuilder(manifest.info()).clearExport().clearThumbnailSource().build();
        return ManifestProto.newBuilder(manifest).setInfo(info).build().toByteArray();
    }

    private static Map<String, String> blobs(ModelFileView view) {
        var hashes = new TreeMap<String, String>();
        for (var chunk : view.getFileView().getAssetView().getChunkTable().values()) {
            if (chunk.type().startsWith(AssetFileConstant.BLOB_CHUNK_PREFIX))
                hashes.put(chunk.type(), HexFormat.of().formatHex(chunk.hash()));
        }
        return hashes;
    }
}
