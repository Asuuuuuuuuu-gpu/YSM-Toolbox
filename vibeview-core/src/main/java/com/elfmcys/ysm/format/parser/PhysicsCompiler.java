package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.schema.model.physics.PhysicsBindPose;
import com.elfmcys.ysm.format.schema.model.physics.PhysicsDefinitionValidator;
import com.elfmcys.ysm.format.schema.model.physics.PhysicsParameters;
import com.elfmcys.ysm.expression.frontend.MolangFrontend;
import com.elfmcys.ysm.proto.mixel.asset.model.data.CubeLegacyProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.CubesProto;
import com.elfmcys.ysm.proto.mixel.common.ProgramProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.BoneProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.GeoModelProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.GeoPropertiesProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.PhysicsModelProto;
import java.io.IOException;
import java.util.Base64;
import java.util.List;

/** Standalone adapter. Input pivots and optional cube centroids are in metres. */
public final class PhysicsCompiler {
    public record Bone(String name, String parent, float[] pivot, float[] rotation, float[] center) {
        public Bone(String name, String parent, float[] pivot, float[] rotation) {
            this(name, parent, pivot, rotation, null);
        }
    }
    public record Request(List<Bone> bones, String json, String compiled) {}
    public record Source(boolean initial, String quantity, ProgramProto program) {}
    public record Asset(List<String> names, byte[] spec, int dynamic, int bodies, int joints, int distances,
                        List<Integer> unanchored, List<Source> sources, Parameters parameters) {}

    /** Per-world scratch. Preserve source declaration order, then expand into
     * the solver's two distinct slot spaces using the upstream parameter plan. */
    public static final class Parameters {
        private final PhysicsParameterPlan initial, dynamic;
        private final float[] inputs, startup, sample;
        Parameters(PhysicsParameterPlan.Binding binding, int count) {
            initial = binding.initial();
            dynamic = binding.sample();
            inputs = new float[count];
            startup = new float[binding.initialSlots().size()];
            sample = new float[binding.slots().size()];
        }
        public int inputs() { return inputs.length; }
        public int slots() { return startup.length + sample.length; }
        public boolean expand(float[] frame, int offset, float[] out, int start) {
            for (int i = 0; i < inputs.length; i++) {
                inputs[i] = frame[offset + i];
                if (!Float.isFinite(inputs[i])) return false;
            }
            if (initial != null && !initial.evaluate(inputs, startup)) return false;
            if (dynamic != null && !dynamic.evaluate(inputs, sample)) return false;
            System.arraycopy(startup, 0, out, start, startup.length);
            System.arraycopy(sample, 0, out, start + startup.length, sample.length);
            return true;
        }
    }

    static GeoModelProto geometry(Request input) throws IOException {
        if (input == null || input.bones == null || input.bones.isEmpty() || input.bones.size() > 65536)
            throw new IOException("物理模型骨骼数量异常");
        var geometry = GeoModelProto.newBuilder().setProperties(GeoPropertiesProto.newBuilder().build());
        var cubes = CubesProto.newBuilder();
        for (var bone : input.bones) {
            if (bone == null || bone.name == null || bone.pivot == null || bone.rotation == null
                || bone.pivot.length != 3 || bone.rotation.length != 3) throw new IOException("物理骨骼缺少绑定姿势");
            var builder = BoneProto.newBuilder().setName(bone.name);
            if (bone.parent != null && !bone.parent.isEmpty()) builder.setParent(bone.parent);
            for (float v : bone.pivot) builder.addPivot(v * 16);
            for (float v : bone.rotation) builder.addRotate(v);
            // Automatic endpoints depend only on the mean of a bone's vertices.
            if (bone.center != null) {
                if (bone.center.length != 3) throw new IOException("物理骨骼几何中心需要三维向量");
                var cube = CubeLegacyProto.newBuilder();
                for (float value : bone.center) {
                    if (!Float.isFinite(value)) throw new IOException("物理骨骼几何中心无效");
                    cube.addPos(value);
                }
                cubes.addCubesLegacy(cube.build());
                builder.setCubeCount(1);
            }
            geometry.addBones(builder.build());
        }
        return geometry.setCubes(java.nio.ByteBuffer.wrap(cubes.build().toByteArray())).build();
    }

    static PhysicsDefinitionValidator.Result parse(String path, String json, PhysicsBindPose pose,
                                                     GeoModelProto geo) throws IOException {
        var errors = new java.util.ArrayList<String>();
        var parsed = PhysicsRawParser.parse(path, json, pose, geo, new MolangFrontend(), f -> errors.add(f.toString()));
        if (!errors.isEmpty()) throw new IOException("物理表达式无效 · " + errors.get(0));
        return parsed;
    }

    /** MXC stores the admitted definition, not the transient Jolt runtime spec. */
    public static byte[] encode(Request input) throws IOException {
        if (input.json == null) throw new IOException("缺少物理配置");
        var geo = geometry(input);
        var definition = parse("physics", input.json, PhysicsBindPose.from(geo), geo).definition();
        if (definition.getSerializedSize() > 10 * 1024 * 1024) throw new IOException("展开后物理定义超出限制");
        return definition.toByteArray();
    }

    public static Asset compile(Request input) throws IOException {
        var geo = geometry(input);
        var pose = PhysicsBindPose.from(geo);
        if (input.compiled == null && input.json == null) throw new IOException("缺少物理配置");
        var admitted = input.compiled == null ? parse("physics", input.json, pose, geo) :
            PhysicsDefinitionValidator.validate(PhysicsModelProto.parseFrom(Base64.getDecoder().decode(input.compiled)), pose);
        var order = pose.preorder().stream().map(pose::bone).toList();
        var binding = PhysicsParameterPlan.bind(admitted.definition());
        var spec = PhysicsSpecCompiler.compileSpec(admitted.definition(), pose, order, binding);
        var sources = new java.util.ArrayList<Source>();
        for (var source : admitted.definition().sources()) {
            var quantity = source.quantity();
            sources.add(new Source(PhysicsParameters.isInitialization(quantity), quantity.name(), source.program()));
        }
        return new Asset(order.stream().map(PhysicsBindPose.Bone::name).toList(), spec.toByteArray(),
            spec.dynamicBoneCount(), spec.bodies().size(), spec.joints().size(), spec.distanceJoints().size(),
            admitted.unanchoredMode2Bodies().stream().map(PhysicsDefinitionValidator.MissingAnchor::bodyIndex).toList(),
            sources, new Parameters(binding, sources.size()));
    }
}
