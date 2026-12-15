package vibeview.core;

import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.format.schema.model.ModelFileView;
import com.elfmcys.ysm.natives.NativeRuntime;
import com.elfmcys.ysm.natives.legacy.LegacyInspection;
import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import com.elfmcys.ysm.expression.EncodedProgramMapper;
import com.elfmcys.ysm.internal.expression.semaweave.program.PortableProgramCodecs;
import com.elfmcys.ysm.proto.mixel.asset.model.data.GeoModelProto;
import com.elfmcys.ysm.util.ProtoBytes;

import java.nio.file.Files;
import java.nio.file.Path;

public final class InspectModel {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Expected a native library and a .ysm or .mxc model");
        Path library = Path.of(args[0]).toRealPath();
        Path model = Path.of(args[1]).toRealPath();
        NativeRuntime.load(library.toString());
        System.out.println("Native runtime: " + NativeRuntime.initialize(new NativeRuntime.JavaConfig(4)));
        var format = ModelFormat.detect(model);
        System.out.println("Format: " + format.label);
        switch (format) {
            case MXC -> inspect(model);
            case YSM_V3 -> LegacyInspection.inspect(model);
            case YSM_V1, YSM_V2 -> {
                try (var workspace = new ModelWorkspace()) {
                    inspect(ModelExport.compileRawBundle(model, workspace.root).stagedContainer());
                }
            }
        }
    }

    private static void inspect(Path container) throws Exception {
        var source = new FileChunkDataSource(container);
        try (var channel = Files.newByteChannel(container)) {
            var model = new ModelFileView(channel);
            System.out.println("Model: " + model.getModelHash());
            for (var target : model.getRenderTargets()) {
                var data = target.readDefinition(() -> false, source);
                System.out.printf("Target %s, textures %s%n", target.id(), target.getTextureNames());
                printDefinition(data);
            }
        }
    }

    public static void printDefinition(ModelDataProto data) throws Exception {
        for (var entry : data.geoModels().object2ObjectEntrySet()) {
            var geo = GeoModelProto.parseFrom(ProtoBytes.copy(entry.getValue()));
            System.out.printf("  %s: %d bones%n", entry.getKey(), geo.bones().size());
        }
        for (var file : data.animationFiles().object2ObjectEntrySet()) {
            for (var animation : file.getValue().animations()) {
                int roots = 0;
                for (var frame : animation.instructionKeyframes()) {
                    for (var program : frame.programs()) {
                        var decoded = EncodedProgramMapper.decode(program, PortableProgramCodecs.v1());
                        roots += decoded.program().roots().size();
                    }
                }
                System.out.printf("  %s/%s: %d timeline AST roots%n", file.getKey(), animation.name(), roots);
            }
        }
    }
}
