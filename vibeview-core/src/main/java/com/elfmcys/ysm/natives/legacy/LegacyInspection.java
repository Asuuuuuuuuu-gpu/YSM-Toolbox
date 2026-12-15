package com.elfmcys.ysm.natives.legacy;

import com.elfmcys.ysm.natives.image.Image;
import com.elfmcys.ysm.format.schema.model.ModelOriginVersion;
import com.elfmcys.ysm.proto.mixel.manifest.ManifestProto;
import com.elfmcys.ysm.util.ProtoUtil;
import java.io.IOException;
import java.nio.file.Path;
import vibeview.core.InspectModel;

/** Keep access to the snap2 package-private import protocol confined to this adapter. */
public final class LegacyInspection {
    public static vibeview.core.PreviewBundle preview(Path path) throws Exception {
        try (var response = NativeLegacyImporter.invoke(path)) {
            if (response instanceof NativeLegacyProtocol.Failure failure) {
                throw new IOException(failure.status() + ": " + failure.diagnostic());
            }
            var success = (NativeLegacyProtocol.Success) response;
            var records = success.descriptor().records();
            var payloads = success.payloads();
            var manifest = ManifestProto.parseFrom(ProtoUtil.source(payloads.get(0)));
            var functions = java.util.Map.<String,Object>of();
            var buffers = new java.util.HashMap<Integer, LegacyPayloadBuffer>();
            for (int i = 0; i < records.size(); i++) {
                var record = records.get(i);
                if (record.kind() == NativeLegacyProtocol.PayloadKind.STRING_DATA) {
                    functions = vibeview.core.PreviewBundle.functions(
                        com.elfmcys.ysm.proto.mixel.asset.strings.StringDataProto.parseFrom(ProtoUtil.source(payloads.get(i))));
                }
                if (record.kind() == NativeLegacyProtocol.PayloadKind.MODEL_DATA
                    || record.kind() == NativeLegacyProtocol.PayloadKind.BLOB_IMAGE) {
                    buffers.put(record.logicalId(), payloads.get(i));
                }
            }
            var targets = new java.util.ArrayList<vibeview.core.PreviewBundle.Target>();
            for (var target : manifest.renderTargets()) {
                var skins = new java.util.TreeMap<String,String>();
                for (var texture : target.textures().object2ObjectEntrySet()) {
                    try (var image = Image.probe(buffers.get(texture.getValue().uv().blobId()))) {
                        skins.put(texture.getKey(), vibeview.core.PreviewBundle.png(image));
                    }
                }
                var model = LegacyControllerData.read(buffers.get(target.blobId()).nio());
                targets.add(vibeview.core.PreviewBundle.target(target.targetId(), target.settings().forceCulling(),
                    skins, model, null, target.kind().name(), target.match()));
            }
            var info = manifest.info();
            // The legacy payload stores a historical behavior level, independent of the
            // container's inner version. Match LegacyFormalModelMapper.manifest here.
            String origin;
            try {
                origin = ModelOriginVersion.toModVersion(Integer.parseInt(info.properties().originVer()));
            } catch (IllegalArgumentException invalid) {
                throw new IOException("无法识别旧版模型的行为版本 " + info.properties().originVer(), invalid);
            }
            return new vibeview.core.PreviewBundle(1, info.hasMetadata() ? info.metadataUnsafe().name() : "",
                info.settings().previewAnimation().orElse(""), info.settings().defaultTexture().orElse(""),
                targets, success.descriptor().innerVersion(),
                info.hasMetadata() ? info.metadataUnsafe().authors().stream().map(a -> a.name()).toList() : java.util.List.of(),
                vibeview.core.PreviewBundle.catalog(manifest, item -> {
                    var buffer = buffers.get(item.blobId());
                    return buffer == null ? null : Image.probe(buffer);
                }), functions, origin, vibeview.core.PreviewWheel.read(info.settings()), manifest.commonAssets().sounds().size());
        }
    }

    public static void inspect(Path model) throws Exception {
        try (var result = NativeLegacyImporter.invoke(model)) {
            if (result instanceof NativeLegacyProtocol.Failure failure) {
                throw new IOException(failure.status() + ": " + failure.diagnostic());
            }
            var success = (NativeLegacyProtocol.Success) result;
            System.out.println("YSM v3 inner version: " + success.descriptor().innerVersion());
            var records = success.descriptor().records();
            var payloads = success.payloads();
            var mapper = new LegacyFormalModelMapper();
            var manifest = mapper.manifest(ManifestProto.parseFrom(ProtoUtil.source(payloads.get(0))));
            System.out.println("Model: " + manifest.info().properties().modelId());
            for (var target : manifest.renderTargets()) {
                System.out.printf("Target %s, textures %s%n", target.targetId(), target.textures().keySet());
                var record = records.stream().filter(item -> item.kind() == NativeLegacyProtocol.PayloadKind.MODEL_DATA
                    && item.logicalId() == target.blobId()).findFirst().orElseThrow();
                var payload = payloads.get(records.indexOf(record));
                var definition = LegacyControllerData.read(payload.nio());
                InspectModel.printDefinition(mapper.model(definition, target.targetId()));
            }
            for (int index = 0; index < records.size(); index++) {
                var record = records.get(index);
                if (record.kind() != NativeLegacyProtocol.PayloadKind.BLOB_IMAGE
                    && record.kind() != NativeLegacyProtocol.PayloadKind.NAMED_IMAGE) continue;
                try (var image = Image.probe(payloads.get(index))) {
                    if (image.width() != record.meta0() || image.height() != record.meta1()
                        || !image.format().name().equals(record.encoding().name())) {
                        throw new IOException("Image differs from native descriptor: " + record.logicalId());
                    }
                    try (var rgba = image.decodeToBuffer()) {
                        System.out.printf("Image %d %s %dx%d: %d RGBA bytes%n", record.logicalId(),
                            image.format(), image.width(), image.height(), rgba.size());
                    }
                }
            }
            mapper.diagnostics().forEach(System.err::println);
        }
    }
}



