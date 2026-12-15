package vibeview.core;

import com.elfmcys.ysm.format.parser.DefaultAnimationFilter;
import com.elfmcys.ysm.format.parser.ExportCompatibility;
import com.elfmcys.ysm.format.parser.ModelParser;
import com.elfmcys.ysm.format.parser.PhysicsMxcCompiler;
import com.elfmcys.ysm.format.parser.RawCompileResult;
import com.elfmcys.ysm.format.parser.V3Writer;
import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.format.vfs.Directory;
import com.elfmcys.ysm.model.catalog.content.DirectContainerAdmission;
import com.elfmcys.ysm.model.catalog.content.ManagedContainer;
import com.elfmcys.ysm.model.catalog.content.ModelExporter;
import com.elfmcys.ysm.model.domain.CatalogLocation;
import com.elfmcys.ysm.model.domain.CatalogRoot;
import com.elfmcys.ysm.model.storage.PreviewStore;
import com.elfmcys.ysm.natives.NativeArchive;
import com.elfmcys.ysm.natives.legacy.LegacyModelImporter;
import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import com.elfmcys.ysm.proto.mixel.manifest.info.PreviewSource;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

final class ModelExport {
    record Result(Path file, String modelId, int warnings, String preview) {}

    static final class ConfirmationRequired extends IOException {
        final ExportCompatibility.Report report;

        ConfirmationRequired(ExportCompatibility.Report report) {
            super("导出内容或格式已变更，请核对不兼容项后再导出");
            this.report = report;
        }
    }

    static ExportCompatibility.Report inspect(Path directory) throws IOException {
        checkSource(directory);
        return ExportCompatibility.inspect(directory);
    }

    static Result write(Path directory, Path staging, ModelFormat format) throws Exception {
        return write(directory, staging, format, null);
    }

    static Result write(Path directory, Path staging, ModelFormat format, String confirmation) throws Exception {
        checkSource(directory);
        if (format == ModelFormat.YSM_V1 || format == ModelFormat.YSM_V2) {
            if (confirmation != null) throw new IOException("源文件包无需舍弃内容，请重新选择格式");
            var output = staging.resolve("model.ysm");
            LegacyExport.write(directory, output, format == ModelFormat.YSM_V1 ? 1 : 2);
            return verifySource(output, staging);
        }
        var report = ExportCompatibility.inspect(directory);
        var plan = format == ModelFormat.YSM_V3 ? report.v3() : report.mxc();
        if (plan.issues().isEmpty()) {
            if (confirmation != null) throw new ConfirmationRequired(report);
            return writeCompiled(directory, staging, format);
        }
        if (!plan.confirmation().equals(confirmation)) throw new ConfirmationRequired(report);
        // Always stage an independent copy. Neither the original folder nor
        // the uploaded source is ever modified, including on failed exports.
        try (var copy = new ModelWorkspace()) {
            var filtered = ExportCompatibility.copyWithout(directory, copy.root.resolve("model"), plan);
            return writeCompiled(filtered, staging, format);
        }
    }

    static Result verifyPrepared(Path output, Path staging, ModelFormat format) throws Exception {
        if (format != ModelFormat.YSM_V1 && format != ModelFormat.YSM_V2)
            throw new IOException("仅能回读 YSM v1 或 v2 源文件包");
        LegacyExport.verify(output, null, format == ModelFormat.YSM_V1 ? 1 : 2);
        return verifySource(output, staging);
    }

    // Independent importer for bytes produced by the shared worker. Never
    // recompile the source or replace the file between verification and save.
    static Result verifyCompiled(Path output, Path staging, ModelFormat format) throws IOException {
        if (format != ModelFormat.MXC && format != ModelFormat.YSM_V3 || ModelFormat.detect(output) != format)
            throw new IOException("待验证文件与指定编译格式不匹配");
        if (format == ModelFormat.YSM_V3) {
            var imported = new LegacyModelImporter().stage(output, staging);
            verify(imported.stagedContainer(), imported);
            return new Result(output, imported.modelHash().toString(), imported.diagnostics().size(), "embedded");
        }
        var container = ManagedContainer.openDirect(output, new CatalogLocation(CatalogRoot.LOCAL, "model.mxc"));
        try (var representation = container.representation()) {
            DirectContainerAdmission.requireEmbeddedPreview(container);
        }
        try (var checked = ManagedContainer.verifyFile(output)) {
            var chunks = new FileChunkDataSource(output);
            for (var target : checked.view().getRenderTargets()) target.readDefinition(() -> false, chunks);
            return new Result(output, checked.modelId().toString(), 0, "embedded");
        }
    }

    private static Result verifySource(Path output, Path staging) throws IOException {
        var compiled = compileRawBundle(output, staging);
        verify(compiled.stagedContainer(), compiled);
        return new Result(output, compiled.modelHash().toString(), compiled.diagnostics().size(), "source");
    }

    private static Result writeCompiled(Path directory, Path staging, ModelFormat format) throws Exception {
        if (format == ModelFormat.YSM_V3) {
            var compiled = compileDirectory(directory, staging);
            var output = staging.resolve("model.ysm");
            String expected = V3Writer.write(directory, output);
            var imported = new LegacyModelImporter().stage(output, staging);
            if (!expected.equals(imported.modelHash().toString())) throw new IOException("YSM v3 模型标识校验失败");
            verify(imported.stagedContainer(), imported);
            return new Result(output, expected, compiled.diagnostics().size() + imported.diagnostics().size(), "embedded");
        }
        var result = PhysicsMxcCompiler.compile(directory, staging);
        var compiled = result.compiled();
        var container = ManagedContainer.openDirect(compiled.stagedContainer(), new CatalogLocation(CatalogRoot.LOCAL, "model"));
        var output = staging.resolve("model.mxc");
        try (var representation = container.representation()) {
            var view = representation.view();
            var thumbnail = view.thumbnailChunk();
            boolean authored = thumbnail != null && view.getThumbnailPreviewSource() != PreviewSource.UNSPECIFIED;
            try (var preview = authored
                ? PreviewStore.read(view.thumbnailSource(container.chunks()), thumbnail.size())
                : generatedPreview(staging.resolve("preview.png"))) {
                ModelExporter.export(container, preview, output, "YSM Toolbox");
            }
            verify(output, compiled, result.physics());
            return new Result(output, compiled.modelHash().toString(), compiled.diagnostics().size() + result.warnings(),
                authored ? "author" : "generated");
        }
    }

    private static PreviewStore.EncodedPreview generatedPreview(Path path) throws IOException {
        if (!Files.isRegularFile(path)) throw new IOException("模型缺少作者预览图，且未生成可用的模型预览图");
        return PreviewStore.decode(Files.readAllBytes(path));
    }

    private static void checkSource(Path directory) throws IOException {
        if (!Files.isRegularFile(directory.resolve("ysm.json"))
            && !(Files.isRegularFile(directory.resolve("main.json")) && Files.isRegularFile(directory.resolve("arm.json")))) {
            throw new IOException("模型缺少 ysm.json，旧版模型需同时包含 main.json 和 arm.json");
        }
    }

    static RawCompileResult compileDirectory(Path directory, Path staging) throws IOException {
        try (var source = new Directory(directory)) {
            return ModelParser.compile(source, staging, DefaultAnimationFilter.keepAll());
        }
    }

    static RawCompileResult compileRawBundle(Path bundle, Path staging) {
        try (var archive = NativeArchive.open(bundle.toAbsolutePath().toString())) {
            // Older bundles use main.json and arm.json. The YSM parser infers their manifest.
            return ModelParser.compile(archive, staging, DefaultAnimationFilter.keepAll());
        }
    }

    private static void verify(Path file, RawCompileResult compiled) throws IOException {
        verify(file, compiled, null);
    }

    private static void verify(Path file, RawCompileResult compiled, byte[] physics) throws IOException {
        try (var checked = ManagedContainer.verifyFile(file)) {
            if (!checked.modelId().equals(compiled.modelHash())) throw new IOException("导出前后模型标识不一致");
            var chunks = new FileChunkDataSource(file);
            boolean verified = physics == null;
            for (var target : checked.view().getRenderTargets()) {
                if (physics != null && "player".equals(target.id())) {
                    checked.view().getFileView().readProtoBlob(() -> false, chunks, target.descriptor().blobId(), input -> {
                        if (!Arrays.equals(physics, PhysicsSource.readCompiled(input)))
                            throw new IOException("MXC 导出前后物理定义不一致");
                        return ModelDataProto.parseFrom(input);
                    });
                    verified = true;
                } else target.readDefinition(() -> false, chunks);
            }
            if (!verified) throw new IOException("MXC 缺少带物理定义的 player 目标");
        }
    }
}
