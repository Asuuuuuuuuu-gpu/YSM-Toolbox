package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.schema.model.physics.PhysicsBindPose;
import com.elfmcys.ysm.format.schema.model.physics.PhysicsDefinitionValidator;
import com.elfmcys.ysm.proto.mixel.asset.model.data.BoneProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.GeoModelProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.GeoPropertiesProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.PhysicsModelProto;
import java.io.IOException;
import java.util.Base64;
import java.util.List;

/** Adapter for the standalone subset of experimental/jolt. Input pivots are in metres. */
public final class PhysicsCompiler {
    public record Bone(String name, String parent, float[] pivot, float[] rotation) {}
    public record Request(List<Bone> bones, String json, String compiled) {}
    public record Asset(List<String> names, byte[] spec, int dynamic, int bodies, int joints, int distances,
                        List<Integer> unanchored) {}

    static PhysicsBindPose bindPose(Request input) throws IOException {
        if (input == null || input.bones == null || input.bones.isEmpty() || input.bones.size() > 65536)
            throw new IOException("物理模型骨骼数量异常");
        var geometry = GeoModelProto.newBuilder().setProperties(GeoPropertiesProto.newBuilder().build())
            .setCubes(java.nio.ByteBuffer.allocate(0));
        for (var bone : input.bones) {
            if (bone == null || bone.name == null || bone.pivot == null || bone.rotation == null
                || bone.pivot.length != 3 || bone.rotation.length != 3) throw new IOException("物理骨骼缺少绑定姿势");
            var builder = BoneProto.newBuilder().setName(bone.name);
            if (bone.parent != null && !bone.parent.isEmpty()) builder.setParent(bone.parent);
            for (float v : bone.pivot) builder.addPivot(v * 16);
            for (float v : bone.rotation) builder.addRotate(v);
            geometry.addBones(builder.build());
        }
        return PhysicsBindPose.from(geometry.build());
    }

    /** MXC stores the admitted definition, not the transient Jolt runtime spec. */
    public static byte[] encode(Request input) throws IOException {
        if (input.json == null) throw new IOException("缺少物理配置");
        var definition = PhysicsRawParser.parse(input.json, bindPose(input)).definition();
        if (definition.getSerializedSize() > 10 * 1024 * 1024) throw new IOException("展开后物理定义超出限制");
        return definition.toByteArray();
    }

    public static Asset compile(Request input) throws IOException {
        var pose = bindPose(input);
        if (input.compiled == null && input.json == null) throw new IOException("缺少物理配置");
        var admitted = input.compiled == null ? PhysicsRawParser.parse(input.json, pose) :
            PhysicsDefinitionValidator.validate(PhysicsModelProto.parseFrom(Base64.getDecoder().decode(input.compiled)), pose);
        var order = pose.preorder().stream().map(pose::bone).toList();
        var spec = PhysicsSpecCompiler.compileSpec(admitted.definition(), pose, order);
        return new Asset(order.stream().map(PhysicsBindPose.Bone::name).toList(), spec.toByteArray(),
            spec.dynamicBoneCount(), spec.bodies().size(), spec.joints().size(), spec.distanceJoints().size(),
            admitted.unanchoredMode2Bodies());
    }
}
