package vibeview.core;

import com.elfmcys.quickbuf.ProtoSource;
import com.elfmcys.ysm.buffer.BufferType;
import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.elfmcys.ysm.format.parser.PhysicsTestPayload;
import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.model.catalog.content.ManagedContainer;
import com.elfmcys.ysm.natives.NativeArchive;
import com.elfmcys.ysm.natives.NativeRuntime;
import com.elfmcys.ysm.proto.mixel.manifest.info.PreviewSource;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

public final class ModelExportCheck {
    private static final String MANIFEST = """
        {"spec":2,"metadata":{"name":"测试模型","authors":[{"name":"作者"}],"license":{"type":"test"}},
         "properties":{%s},
         "files":{"player":{"model":{"main":"主体.json","arm":"主体.json"},
            "texture":["贴图/皮肤.png"],"animation":{"main":"动画.json"}}}}
        """;
    private static final String GEOMETRY = """
        {"format_version":"1.12.0","minecraft:geometry":[{
          "description":{"identifier":"geometry.export","texture_width":16,"texture_height":16},
          "bones":[{"name":"root","pivot":[0,0,0],"cubes":[{"origin":[0,0,0],"size":[2,2,2],"uv":[0,0]}]}]}]}
        """;

    public static void main(String[] args) throws Exception {
        NativeRuntime.load(Path.of(args[0]).toRealPath().toString());
        NativeRuntime.initialize(new NativeRuntime.JavaConfig(4));
        com.elfmcys.ysm.natives.legacy.LegacyControllerDataCheck.check();
        String id = export(ModelFormat.MXC, false);
        for (var version : new ModelFormat[]{ModelFormat.YSM_V1, ModelFormat.YSM_V2}) {
            if (!id.equals(export(version, false))) throw new AssertionError("Model identity changed in " + version);
        }
        export(ModelFormat.MXC, true);
        var v3 = export(ModelFormat.YSM_V3, false);
        if (!v3.equals(export(ModelFormat.YSM_V3, false)) || v3.equals(export(ModelFormat.YSM_V3, true)))
            throw new AssertionError("Unstable or stale v3 identity");
        legacyLayout(ModelFormat.YSM_V3);
        largeV3();
        compatibility();
        var legacyId = legacyLayout(ModelFormat.MXC);
        for (var version : new ModelFormat[]{ModelFormat.YSM_V1, ModelFormat.YSM_V2}) {
            if (!legacyId.equals(legacyLayout(version))) throw new AssertionError("Legacy identity changed in " + version);
        }
        invalidPackage();
        physicsRoundTrip();
        if (args.length >= 3) physicsSample(Path.of(args[1]), Path.of(args[2]));
    }

    private static final String PHYSICS = """
        {"chains":[{"root_bone":"hair","endpoint_offset":[0,-0.25,0],"radius":0.025,"limit_angle":55}],
         "colliders":[{"bone":"root","local_position":[0,0.22,0],"shape":{"type":"SPHERE","radius":0.10}}]}
        """;

    private static void requireConfirmation(Path source, Path staging, ModelFormat format, String key) throws Exception {
        try {
            ModelExport.write(source, staging, format, key);
            throw new AssertionError("Export bypassed confirmation for " + format);
        } catch (ModelExport.ConfirmationRequired expected) {
            if (Files.exists(staging.resolve("model.ysm")) || Files.exists(staging.resolve("model.mxc")))
                throw new AssertionError("Wrote before consent");
        }
    }

    private static void compatibility() throws Exception {
        try (var workspace = new ModelWorkspace()) {
            Path dir = Files.createDirectory(workspace.root.resolve("model"));
            var manifest = MANIFEST.formatted("")
                .replace("\"spec\":2", "\"spec\":2,\"owner\":\"example\",\"name\":\"hair\",\"version\":\"1.0.0\"")
                .replace("\"player\":{", "\"player\":{\"physics\":\"物理.json\",")
                .replace("\"arm\":\"主体.json\"", "\"arm\":\"主体.json\",\"custom\":\"主体.json\"")
                .replace("\"main\":\"动画.json\"", "\"main\":\"动画.json\",\"extra\":\"动画.json\",\"addon\":\"备用.json\"");
            var actions = """
                {"animations":{"idle":{"loop":true,"animation_length":1,"anim_time_update":0,"start_delay":"0.1",
                  "loop_delay":1,"override_previous_animation":true,"timeline":{"0.25":"v.hit=1;"}},
                  "run":{"anim_time_update":"q.anim_time + 0.1"},"untouched":{"anim_time_update":false}}}
                """;
            Files.writeString(dir.resolve("ysm.json"), manifest);
            Files.writeString(dir.resolve("主体.json"), GEOMETRY.replace("\"bones\":[",
                "\"bones\":[{\"name\":\"hair\",\"parent\":\"root\",\"pivot\":[0,12,0]},"));
            Files.writeString(dir.resolve("物理.json"), PHYSICS);
            Files.writeString(dir.resolve("动画.json"), actions);
            Files.writeString(dir.resolve("备用.json"), actions);
            Files.writeString(dir.resolve("未引用.json"), actions);
            var png = new BufferedImage(16, 16, BufferedImage.TYPE_INT_ARGB);
            ImageIO.write(png, "png", Files.createDirectory(dir.resolve("贴图")).resolve("皮肤.png").toFile());
            ImageIO.write(png, "png", workspace.root.resolve("preview.png").toFile());
            var report = ModelExport.inspect(dir);
            var v3 = report.v3();
            var mxc = report.mxc();
            if (v3.issues().size() != 6 || mxc.issues().size() != 7
                || v3.issues().stream().filter(i -> i.field().equals("anim_time_update")).count() != 2
                || mxc.issues().stream().anyMatch(i -> i.code().equals("physics") || i.code().equals("identity"))
                || !report.equals(ModelExport.inspect(dir))) throw new AssertionError("Incorrect loss list " + report);
            requireConfirmation(dir, workspace.root, ModelFormat.YSM_V3, null);
            requireConfirmation(dir, workspace.root, ModelFormat.YSM_V3, mxc.confirmation());
            requireConfirmation(dir, workspace.root, ModelFormat.MXC, v3.confirmation());
            Files.writeString(dir.resolve("动画.json"), actions.replace("v.hit=1", "v.hit=2"));
            requireConfirmation(dir, workspace.root, ModelFormat.YSM_V3, v3.confirmation());
            Files.writeString(dir.resolve("动画.json"), actions);
            var v3File = ModelExport.write(dir, workspace.root, ModelFormat.YSM_V3, v3.confirmation());
            var player = com.elfmcys.ysm.natives.legacy.LegacyInspection.preview(v3File.file()).targets().get(0);
            if (player.physics() != null || player.geometry().containsKey("custom")
                || !player.animations().containsKey("extra/run") || player.animations().containsKey("addon/run")
                || player.animations().get("main/idle").timeline().size() != 1) throw new AssertionError("V3 content");
            var mxcFile = ModelExport.write(dir, workspace.root, ModelFormat.MXC, mxc.confirmation());
            if (!"example/hair@1.0.0".equals(mxcFile.modelId()) || readPhysics(mxcFile) == null)
                throw new AssertionError("MXC lost declared ID or physics");
            if (!manifest.equals(Files.readString(dir.resolve("ysm.json"))) || !actions.equals(Files.readString(dir.resolve("动画.json")))
                || !PHYSICS.equals(Files.readString(dir.resolve("物理.json")))) throw new AssertionError("Source changed");
            var audio = Files.createDirectory(dir.resolve("sounds")).resolve("test.bin");
            Files.write(audio, new byte[4 * 1024 * 1024]);
            if (!ModelExport.inspect(dir).v3().issues().equals(v3.issues())) throw new AssertionError("Exact sound limit");
            Files.write(audio, new byte[]{1}, java.nio.file.StandardOpenOption.APPEND);
            var larger = ModelExport.inspect(dir).v3();
            if (larger.issues().size() != 7 || !larger.issues().get(6).path().equals("sounds/test.bin"))
                throw new AssertionError("Oversize sound missing");
            try (var adjusted = new ModelWorkspace()) {
                var copy = com.elfmcys.ysm.format.parser.ExportCompatibility.copyWithout(dir, adjusted.root.resolve("model"), larger);
                if (Files.exists(copy.resolve("sounds/test.bin")) || !Files.exists(audio)
                    || !ModelExport.inspect(copy).v3().issues().isEmpty()
                    || !Files.readString(copy.resolve("动画.json")).contains("start_delay"))
                    throw new AssertionError("Wrong loss scope");
            }
            Files.write(dir.resolve("sounds/bell.wav"), Base64.getDecoder().decode(
                "UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=="));
            var media = ModelExport.inspect(dir);
            for (var plan : new com.elfmcys.ysm.format.parser.ExportCompatibility.Plan[]{media.mxc(), media.v3()}) {
                if (plan.issues().stream().noneMatch(i -> "audioFormat".equals(i.code()) && "sounds/bell.wav".equals(i.path())))
                    throw new AssertionError("Skipped WAV not reported");
            }
            Files.writeString(dir.resolve("物理.json"), PHYSICS + " ".repeat(10 * 1024 * 1024));
            var oversize = ModelExport.inspect(dir);
            if (oversize.mxc().issues().stream().noneMatch(i -> "physicsSize".equals(i.code()))
                || oversize.v3().issues().stream().filter(i -> "files.player.physics".equals(i.field())).count()!=1)
                throw new AssertionError("Missing or duplicated physics size issue");
            System.out.println("V3 and MXC loss reports, stale consent, source preservation, selective copy OK");
        }
        try (var workspace = new ModelWorkspace()) {
            var multi = Files.createDirectory(workspace.root.resolve("multi"));
            Files.writeString(multi.resolve("ysm.json"), """
                {"files":{"player":{"animation":{"fp.arm":"arm.json","iss":"spells.json"}},
                    "vehicles":[{"match":["a"],"animation":"v.json"}],
                    "projectiles":{"b":{"animation":"p.json"}},"arrow":{"animation":"a.json"}}}
                """);
            for (var filename : new String[]{"a", "p", "v", "arm", "spells"}) {
                Files.writeString(multi.resolve(filename + ".json"),
                    "{\"animations\":{\"" + filename + "\":{\"anim_time_update\":0}}}");
            }
            var report = ModelExport.inspect(multi);
            if (report.v3().issues().size() != 5 || report.mxc().issues().size() != 5
                || report.v3().issues().stream().anyMatch(i -> !i.code().equals("animation"))
                || report.mxc().issues().stream().filter(i -> i.code().equals("group")).count() != 2)
                throw new AssertionError("Alias or replacement target coverage: " + report);
        }
        try (var workspace = new ModelWorkspace()) {
            var legacy = Files.createDirectory(workspace.root.resolve("legacy"));
            Files.writeString(legacy.resolve("main.json"), GEOMETRY);
            Files.writeString(legacy.resolve("arm.json"), GEOMETRY);
            Files.writeString(legacy.resolve("main.animation.json"), "{\"animations\":{\"test\":{\"anim_time_update\":1}}}");
            var report = ModelExport.inspect(legacy);
            if (report.mxc().issues().size() != 1 || !report.v3().issues().get(0).name().equals("test"))
                throw new AssertionError("Legacy animation not checked");
        }
    }

    private static void physicsRoundTrip() throws Exception {
        var split = ProtoSource.newInstance(new byte[]{34, 2, 10, 0, 26, 0, 34, 4, 18, 2, 16, 0});
        if (!Arrays.equals(PhysicsSource.readCompiled(split), new byte[]{10, 0, 18, 2, 16, 0})
            || split.getTotalBytesRead() != 0) throw new AssertionError("Physics message merge");
        physicsMap();
        var huge = ProtoSource.newInstance(new byte[]{34, (byte) 129, (byte) 128, (byte) 128, 5});
        if (PhysicsSource.fromModel(huge).error() == null || huge.getTotalBytesRead() != 0)
            throw new AssertionError("Physics field size limit");
        String first = physicsFixture(PHYSICS, false);
        String repeated = physicsFixture(PHYSICS, false);
        String changed = physicsFixture(PHYSICS.replace("55", "30"), false);
        if (!first.equals(repeated) || first.equals(changed)) throw new AssertionError("MXC source identity");
        String named = physicsFixture(PHYSICS, true);
        if (!named.equals("example/hair@1.0.0")) throw new AssertionError("Declared model ID changed");
        for (var raw : new String[]{null, PHYSICS.replace("hair", "unknown-bone")}) {
            try {
                physicsFixture(raw, false);
                throw new AssertionError("Dropped invalid physics");
            } catch (IOException expected) {
                if (!expected.getMessage().contains("物理.json")) throw expected;
            }
        }
        System.out.println("MXC physics: source hash, bind pose, preview, missing / invalid input OK");
    }

    private static void physicsMap() throws Exception {
        byte[] body = {18, 2, 16, 1};
        // Public map entry, built independently of the production writer.
        byte[] entry = {34, 12, 10, 4, 'm', 'a', 'i', 'n', 18, 4, 18, 2, 16, 1};
        for (var payload : new byte[][]{entry, {34, 4, 18, 2, 16, 1}}) {
            var input = ProtoSource.newInstance(payload);
            if (!Arrays.equals(body, PhysicsSource.readCompiled(input)) || input.getTotalBytesRead() != 0)
                throw new AssertionError("Public and legacy physics must yield the same body");
            if (PhysicsSource.fromModel(input, false).error() == null)
                throw new AssertionError("Physics outside player");
        }
        if (PhysicsSource.fromModel(ProtoSource.newInstance(new byte[]{26, 0}), false) != null)
            throw new AssertionError("Unexpected physics on an ordinary non-player target");
        byte[] other = entry.clone();
        other[4] = 'z';
        var both = new ByteArrayOutputStream();
        both.writeBytes(entry);
        both.writeBytes(other);
        for (var invalid : new byte[][]{other, both.toByteArray(), {34, 6, 10, 4, 'm', 'a', 'i', 'n'},
                {34, 6, 18, 4, 18, 2, 16, 1}}) {
            var input = ProtoSource.newInstance(invalid);
            if (PhysicsSource.fromModel(input).error() == null || input.getTotalBytesRead() != 0)
                throw new AssertionError("Expected a recoverable physics diagnostic");
        }
    }

    private static String physicsFixture(String raw, boolean author) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            var manifest = MANIFEST.formatted(author ? "\"thumbnail\":\"作者.png\"" : "")
                .replace("\"player\":{", "\"player\":{\"physics\":\"配置/物理.json\",");
            if (author) manifest = manifest.replace("\"spec\":2", """
                "spec":2,"owner":"example","name":"hair","version":"1.0.0"
                """);
            file(zip, "model/ysm.json", manifest);
            if (raw != null) file(zip, "model/配置/物理.json", raw);
            file(zip, "model/主体.json", GEOMETRY.replace("\"bones\":[",
                "\"bones\":[{\"name\":\"hair\",\"parent\":\"root\",\"pivot\":[0,12,0]},"));
            file(zip, "model/动画.json", "{\"animations\":{\"idle\":{\"loop\":true,\"animation_length\":1}}}");
            image(zip, "model/贴图/皮肤.png", 16, 16);
            if (author) image(zip, "model/作者.png", 8, 16);
            image(zip, "preview.png", 156, 270);
        }
        try (var workspace = new ModelWorkspace()) {
            var upload = workspace.receive(new ByteArrayInputStream(bytes.toByteArray()), "source.zip");
            var directory = workspace.unpack(upload);
            var result = ModelExport.write(directory, workspace.root, ModelFormat.MXC);
            if (!result.preview().equals(author ? "author" : "generated")) throw new AssertionError("Preview changed");
            var request = readPhysics(result);
            var original = new PhysicsCompiler.Request(request.bones(), raw, null);
            requireEquivalent(original, request);
            return result.modelId();
        }
    }

    private static PhysicsCompiler.Request readPhysics(ModelExport.Result result) throws Exception {
        try (var checked = ManagedContainer.verifyFile(result.file())) {
            var view = checked.view();
            var source = new FileChunkDataSource(result.file());
            PhysicsCompiler.Request request = null;
            for (var target : view.getRenderTargets()) {
                var model = target.readDefinition(() -> false, source);
                var payload = view.getFileView().readBlobPayload(() -> false, source, target.descriptor().blobId(),
                    BufferType.ARRAY);
                var input = ProtoSource.newInstance(payload.nio());
                var embedded = PhysicsSource.fromModel(input);
                if (input.getTotalBytesRead() != 0) throw new AssertionError("ModelData cursor was not restored");
                if (!target.id().equals("player")) {
                    if (embedded != null) throw new AssertionError("Physics copied to " + target.id());
                    continue;
                }
                if (embedded == null || embedded.compiled() == null) throw new AssertionError("No player physics");
                requireMainEntry(input, Base64.getDecoder().decode(embedded.compiled()));
                var player = PreviewBundle.target("player", false, Map.of(), model);
                var bones = player.geometry().get("main").stream().map(b ->
                    new PhysicsCompiler.Bone(b.name(), b.parent(), b.pivot(), b.rotation())).toList();
                request = new PhysicsCompiler.Request(bones, null, embedded.compiled());
            }
            if (request == null) throw new AssertionError("No player");
            return request;
        }
    }

    private static void requireMainEntry(ProtoSource input, byte[] physics) throws IOException {
        int entries = 0;
        for (int tag; (tag = input.readTag()) != 0;) {
            if (tag != 34) {
                if (!input.skipField(tag)) throw new AssertionError("Truncated ModelData");
                continue;
            }
            int limit = input.pushLimit(input.readRawVarint32());
            if (input.readTag() != 10 || !"main".equals(input.readString()) || input.readTag() != 18
                    || input.readRawVarint32() != physics.length)
                throw new AssertionError("Missing ModelData.physics[main]");
            byte[] value = new byte[physics.length];
            input.readRawBytes(value, 0, value.length);
            if (!Arrays.equals(value, physics) || input.readTag() != 0)
                throw new AssertionError("Wrong physics entry payload");
            input.popLimit(limit);
            entries++;
        }
        if (entries != 1) throw new AssertionError("Expected a single physics map entry");
    }

    private static PhysicsCompiler.Asset requireEquivalent(PhysicsCompiler.Request original,
        PhysicsCompiler.Request exported) throws Exception {
        var raw = PhysicsCompiler.compile(original);
        var read = PhysicsCompiler.compile(exported);
        var expected = PhysicsSource.readCompiled(ProtoSource.newInstance(PhysicsTestPayload.model(original)));
        if (!Arrays.equals(expected, Base64.getDecoder().decode(exported.compiled())))
            throw new AssertionError("Raw and exported PhysicsModel differ");
        if (!raw.names().equals(read.names())) throw new AssertionError("Jolt bone order changed");
        int mismatch = Arrays.mismatch(raw.spec(), read.spec());
        if (mismatch >= 0) throw new AssertionError("Jolt specification changed at byte " + mismatch);
        return read;
    }

    // Mirror the viewer's source upload. Both the native solver and the
    // optional isolated upstream compiler check use the same private input.
    static Path stageSample(ModelWorkspace workspace, Path archive) throws Exception {
        var upload = workspace.root.resolve("source.zip");
        long remaining = ModelWorkspace.LIMIT;
        try (var source = new ZipFile(archive.toFile()); var zip = new ZipOutputStream(Files.newOutputStream(upload))) {
            for (var entry : java.util.Collections.list(source.entries())) {
                if (entry.isDirectory()) continue;
                if (entry.getSize() < 0 || entry.getSize() > remaining) throw new ModelWorkspace.TooLarge();
                remaining -= entry.getSize();
                zip.putNextEntry(new ZipEntry("model/" + entry.getName()));
                try (var in = source.getInputStream(entry)) { in.transferTo(zip); }
                zip.closeEntry();
            }
            image(zip, "preview.png", 156, 270);
        }
        return workspace.unpack(upload);
    }

    private static void physicsSample(Path archive, Path nativeLibrary) throws Exception {
        System.load(nativeLibrary.toRealPath().toString());
        try (var workspace = new ModelWorkspace()) {
            var directory = stageSample(workspace, archive);
            var result = ModelExport.write(directory, workspace.root, ModelFormat.MXC);
            var exported = readPhysics(result);
            var original = JoltWorldCheck.sample(archive.toString());
            var asset = requireEquivalent(original, exported);
            try (var world = new JoltWorld("mxc", asset)) {
                var frame = ByteBuffer.allocate(world.frame.length * 4).order(ByteOrder.LITTLE_ENDIAN);
                for (int i = 0; i < asset.names().size(); i++) {
                    var name = asset.names().get(i);
                    var bone = exported.bones().stream().filter(b -> b.name().equals(name)).findFirst().orElseThrow();
                    for (int k = 0; k < 3; k++) {
                        frame.putFloat((5+i*14+k)*4, bone.rotation()[k]);
                        frame.putFloat((5+i*14+6+k)*4, 1);
                    }
                }
                frame.putFloat(0, 1f/60);
                for (int i = 0; i < 180; i++) {
                    frame.putFloat(4, i < 60 ? 0 : i < 72 ? (i-60)*.05f : .6f);
                    var response = ByteBuffer.wrap(world.step(frame.array())).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
                    if (response.remaining() != asset.dynamic()*7) throw new AssertionError("Dynamic bone count");
                    while (response.hasRemaining()) if (!Float.isFinite(response.get())) throw new AssertionError("Jolt frame");
                }
            }
            System.out.printf("MXC %s (%d bytes, %s), model %s, %d warnings%n", archive.getFileName(),
                Files.size(result.file()), result.preview(), result.modelId(), result.warnings());
            System.out.printf("Raw and MXC: %d bones, %d dynamic, %d bodies, %d joints, %d distances, %d spec bytes, 180 frames%n",
                asset.names().size(), asset.dynamic(), asset.bodies(), asset.joints(), asset.distances(), asset.spec().length);
        }
    }

    private static String legacyLayout(ModelFormat format) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            file(zip, "model/main.json", GEOMETRY);
            file(zip, "model/arm.json", GEOMETRY);
            file(zip, "model/info.json", "{\"name\":\"旧版模型\",\"authors\":[\"作者\"]}");
            file(zip, "model/main.animation.json", "{\"animations\":{\"idle\":{\"loop\":true,\"animation_length\":1}}}");
            image(zip, "model/皮肤.png", 16, 16);
            image(zip, "preview.png", 156, 270);
        }
        try (var workspace = new ModelWorkspace()) {
            var upload = workspace.receive(new ByteArrayInputStream(bytes.toByteArray()), "source.zip");
            var directory = workspace.unpack(upload);
            var result = ModelExport.write(directory, workspace.root, format);
            if (ModelFormat.detect(result.file()) != format) throw new AssertionError("Legacy format");
            if (format == ModelFormat.MXC) {
                try (var checked = ManagedContainer.verifyFile(result.file())) {
                    var metadata = checked.view().getManifest().info().metadataUnsafe();
                    if (!metadata.name().equals("旧版模型") || metadata.authors().size() != 1)
                        throw new AssertionError("Legacy metadata lost");
                }
            } else if (format == ModelFormat.YSM_V3) {
                checkV3(result, "旧版模型");
            } else {
                try (var archive = NativeArchive.open(result.file().toString())) {
                    if (archive.hasFile("ysm.json") || archive.members().size() != 5 || !archive.hasFile("main.animation.json"))
                        throw new AssertionError("Legacy source layout changed");
                }
            }
            return result.modelId();
        }
    }

    private static String export(ModelFormat format, boolean author) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            file(zip, "model/ysm.json", MANIFEST.formatted(author ? "\"thumbnail\":\"作者.png\"" : ""));
            file(zip, "model/主体.json", GEOMETRY);
            file(zip, "model/动画.json", """
                {"animations":{"idle":{"loop":true,"animation_length":1,"timeline":{"0.0":"v.x=1;"}}}}
                """);
            image(zip, "model/贴图/皮肤.png", 16, 16);
            if (author) image(zip, "model/作者.png", 8, 16);
            image(zip, "preview.png", 156, 270);
        }
        Path temporary;
        String id;
        try (var workspace = new ModelWorkspace()) {
            temporary = workspace.root;
            var upload = workspace.receive(new ByteArrayInputStream(bytes.toByteArray()), "source.zip");
            var directory = workspace.unpack(upload);
            var result = ModelExport.write(directory, temporary, format);
            id = result.modelId();
            if (ModelFormat.detect(result.file()) != format) throw new AssertionError("Wrong container version");
            if (format == ModelFormat.MXC) {
                try (var checked = ManagedContainer.verifyFile(result.file())) {
                    var info = checked.view().getManifest().info();
                    if (!info.hasExport() || !info.metadataUnsafe().name().equals("测试模型")
                        || info.metadataUnsafe().authors().size() != 1) throw new AssertionError("Lost export metadata");
                    var expected = author ? PreviewSource.RAW : PreviewSource.GENERATED;
                    if (checked.view().getThumbnailPreviewSource() != expected) throw new AssertionError("Preview provenance");
                    var chunks = new FileChunkDataSource(result.file());
                    try (var image = checked.view().thumbnailSource(chunks).open()) {
                        if (image.width() != (author ? 8 : 156) || image.height() != (author ? 16 : 270))
                            throw new AssertionError("Wrong preview selected");
                    }
                }
            } else if (format == ModelFormat.YSM_V3) {
                checkV3(result, "测试模型");
                var bundle = com.elfmcys.ysm.natives.legacy.LegacyInspection.preview(result.file());
                // 2.6.5 shares historical level 31 with 2.6.0, the label used by the importer.
                if (!"2.6.0".equals(bundle.originVersion())) throw new AssertionError("Wrong default v3 origin");
                var header = publicV3Header(result.file());
                if (!header.contains("<hash> " + id.substring(5, 37) + "\r\n")
                    || !header.contains("\r\n    <model-main> ") || !header.contains("\r\n    <model-arm> ")
                    || !header.contains("\r\n    <animation-main> ") || !header.contains("\r\n    <texture> 皮肤 ")
                    || !java.util.regex.Pattern.compile("<rand> [0-9a-f]{16}\\r\\n").matcher(header).find())
                    throw new AssertionError("Incomplete historical v3 resource summary");
            } else {
                try (var archive = NativeArchive.open(result.file().toString())) {
                    if (archive.members().size() != 4 || !archive.hasFile("贴图/皮肤.png") || archive.hasFile("preview.png"))
                        throw new AssertionError("Wrong source files");
                }
            }
        }
        if (Files.exists(temporary)) throw new AssertionError("Staging left behind");
        return id;
    }

    private static String publicV3Header(Path output) throws IOException {
        byte[] bytes = Files.readAllBytes(output);
        int end = 0;
        while (end < bytes.length && bytes[end] != 0) end++;
        if (end + 5 > bytes.length || ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).getInt(end + 1) != 3)
            throw new AssertionError("Wrong YSGP version");
        var text = new String(bytes, 0, end, StandardCharsets.UTF_8);
        if (!text.startsWith("\uFEFFYSGP\r\n\r\n") || text.replace("\r\n", "").contains("\n")
            || !text.contains("<format> 32\r\n<crypto> 3\r\n"))
            throw new AssertionError("Wrong v3 summary line endings or codec");
        return text;
    }

    private static void checkV3(ModelExport.Result result, String name) throws Exception {
        var bundle = com.elfmcys.ysm.natives.legacy.LegacyInspection.preview(result.file());
        if (!result.modelId().matches("hash:[0-9a-f]{32}0{32}")) throw new AssertionError("Wrong v3 identity");
        if (bundle.legacyInnerVersion() != 32 || !bundle.name().equals(name)
            || !bundle.authors().equals(java.util.List.of("作者"))) throw new AssertionError("Wrong v3 metadata");
        var player = bundle.targets().get(0);
        if (player.geometry().size() != 2 || player.geometry().get("main").get(0).cubes().size() != 1
            || !player.textures().containsKey("皮肤") || player.animations().isEmpty())
            throw new AssertionError("Lost v3 assets");
    }

    private static void largeV3() throws Exception {
        try (var workspace = new ModelWorkspace()) {
            var dir = Files.createDirectory(workspace.root.resolve("large"));
            Files.writeString(dir.resolve("ysm.json"), MANIFEST.formatted("""
                "preview_animation":"idle","origin_ver":"2.4.2-snapshot-21",
                "width_scale":0.7,"height_scale":1.25,"disable_preview_rotation":true,"all_cutout":true,
                "merge_multiline_expr":true,"extra_animation":{"action":"测试动作"}
                """)
                .replace("\"texture\"", "\"animation_controllers\":[\"控制器.json\"],\"texture\""));
            Files.writeString(dir.resolve("主体.json"), GEOMETRY.replace("\"texture_width\":16",
                "\"texture_width\":16,\"ysm_width_scale\":0.42,\"ysm_height_scale\":1.12"));
            Files.writeString(dir.resolve("动画.json"), """
                {"animations":{"idle":{"animation_length":1,"loop":true,"bones":{"root":{"scale":"v.size ?? 1"}},
                    "timeline":{"0.25":["v.ready ? {","v.hit=1;","};"]},
                    "sound_effects":{"0.75":{"effect":"late"},"0.25":[{"effect":"a"},{"effect":"b"}]}}}}
                """);
            Files.writeString(dir.resolve("控制器.json"), """
                {"animation_controllers":{"player.main":{"initial_state":"stand","states":{
                    "stand":{"animations":["idle"],"on_entry":["v.ready ? {","v.size=1;","};"],
                        "sound_effects":[{"effect":"enter"}],"blend_transition":0.2}}}}}
                """);
            Files.writeString(Files.createDirectory(dir.resolve("lang")).resolve("zh_cn.json"),
                "{\"demo\":\"测试\",\"metadata.name\":\"选模中文名\"}");
            Files.writeString(Files.createDirectory(dir.resolve("functions")).resolve("TestFn.molang"),"return 7;");
            // Force more than one zstd block and many variable-length stream chunks.
            var image = new BufferedImage(256, 256, BufferedImage.TYPE_INT_ARGB);
            var random = new java.util.Random(123);
            for (int y = 0; y < 256; y++) for (int x = 0; x < 256; x++) image.setRGB(x, y, random.nextInt());
            ImageIO.write(image, "png", Files.createDirectory(dir.resolve("贴图")).resolve("皮肤.png").toFile());
            var result = ModelExport.write(dir, workspace.root, ModelFormat.YSM_V3);
            checkV3(result, "测试模型");
            var bundle = com.elfmcys.ysm.natives.legacy.LegacyInspection.preview(result.file());
            if (!"2.4.2-snapshot-21".equals(bundle.originVersion()))
                throw new AssertionError("Expected legacy behavior level 18, received " + bundle.originVersion());
            var catalog = bundle.catalog();
            if (!"选模中文名".equals(catalog.displayName())) throw new AssertionError("Missing localized card name");
            if (!catalog.disableRotation() || catalog.heightScale() != 1.25f || catalog.widthScale() != 0.42f
                || !bundle.targets().get(0).forceCulling()) throw new AssertionError("Wrong v3 card scales or flags: " + catalog);
            if (!bundle.wheel().entries().equals(java.util.List.of(new PreviewWheel.Item("action","测试动作"))))
                throw new AssertionError("Wrong v3 wheel: " + bundle.wheel());
            var timeline = bundle.targets().get(0).animations().get("main/idle").timeline();
            if (timeline.size() != 1 || timeline.get(0).time() != .25f || timeline.get(0).programs().size() != 1)
                throw new AssertionError("Wrong v3 merged timeline: " + timeline);
            var header = publicV3Header(result.file());
            if (!bundle.functions().containsKey("testfn") || !header.contains("<function> testfn ")
                || !header.contains("<language> zh_cn ") || !header.contains("<animation-controller> 控制器 "))
                throw new AssertionError("Wrong v3 function case or named resource assignment");
            var controller = bundle.targets().get(0).controllers().get("player.main");
            if (!controller.states().get("stand").soundEffects().equals(java.util.List.of("enter"))
                || !bundle.targets().get(0).animations().get("main/idle").soundEffects().equals(java.util.List.of(
                    new PreviewBundle.SoundFrame(.25f,"a"), new PreviewBundle.SoundFrame(.25f,"b"),
                    new PreviewBundle.SoundFrame(.75f,"late")))) throw new AssertionError("Lost v3 sound events: "
                    + controller.states().get("stand").soundEffects() + " / "
                    + bundle.targets().get(0).animations().get("main/idle").soundEffects());
            if (Files.size(result.file()) < 131072 || !"idle".equals(bundle.previewAnimation())
                || controller == null || !controller.initialState().equals("stand")
                || controller.states().get("stand").onEntry().size() != 1) throw new AssertionError("v3 controller lost");
        }
    }

    private static void invalidPackage() throws IOException {
        try (var workspace = new ModelWorkspace()) {
            Path upload = workspace.root.resolve("source.zip");
            try (var zip = new ZipOutputStream(Files.newOutputStream(upload))) {
                file(zip, "model/../unexpected", "content");
            }
            try {
                workspace.unpack(upload);
                throw new AssertionError("Invalid path accepted");
            } catch (IOException expected) {
                if (Files.exists(workspace.root.resolve("unexpected"))) throw new AssertionError("Escaped model root");
            }
        }
    }

    private static void file(ZipOutputStream zip, String path, String data) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        zip.write(data.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    private static void image(ZipOutputStream zip, String path, int width, int height) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        var pixels = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        pixels.setRGB(0, 0, 0xffcc7733);
        ImageIO.write(pixels, "png", zip);
        zip.closeEntry();
    }
}
