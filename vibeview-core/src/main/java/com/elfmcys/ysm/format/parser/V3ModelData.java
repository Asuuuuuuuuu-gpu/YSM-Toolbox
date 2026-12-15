package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.parser.pojo.animation.AnimationFile;
import com.elfmcys.ysm.format.parser.pojo.animation.keyframe.BoneKeyFrameList;
import com.elfmcys.ysm.format.parser.pojo.animation.value.UnionValue;
import com.elfmcys.ysm.format.parser.pojo.animation.value.Vector3v;
import com.elfmcys.ysm.format.parser.pojo.controller.AnimationControllerFile;
import com.elfmcys.ysm.format.parser.pojo.model.GeoModel;
import com.elfmcys.ysm.geckolib3.core.keyframe.bone.EasingType;
import com.elfmcys.ysm.proto.mixel.asset.model.data.CubesProto;
import com.elfmcys.ysm.util.ProtoBytes;
import com.google.gson.JsonElement;

import java.io.IOException;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/** Expand snap2's indexed geometry and raw animation objects into the v3.32 layout. */
final class V3ModelData {
    private final V3Data out;

    V3ModelData(V3Data out) { this.out = out; }

    void geometry(GeoModel model, GeoBuilder.Result built) throws IOException {
        var source = model.minecraftGeometry.get(0);
        var geo = built.model;
        var cubes = CubesProto.parseFrom(ProtoBytes.copy(geo.cubes())).cubesLegacy();
        out.count(geo.bones().size());
        int offset = 0, boneIndex = 0;
        for (var bone : geo.bones()) {
            var raw = source.bones.get(boneIndex++);
            out.string(bone.parent().orElse(""));
            int count = bone.cubeCount().orElse(0);
            out.count(count);
            for (int i = 0; i < count; i++) {
                var cube = cubes.get(offset++);
                int faces = cube.posIndices().size() / 4;
                out.count(faces);
                for (int f = 0; f < faces; f++) {
                    for (int j = 0; j < 3; j++) out.number(cube.normal().getFloat(f * 3 + j));
                    for (int k = f * 4; k < f * 4 + 4; k++) {
                        int pos = cube.posIndices().getInt(k), uv = cube.uvIndices().getInt(k);
                        for (int j = 0; j < 3; j++) out.number(cube.pos().getFloat(3 * pos + j));
                        for (int j = 0; j < 2; j++) out.number(cube.uv().getFloat(2 * uv + j));
                    }
                }
                var size = raw.cubes.get(i).size;
                for (int j = 0; j < 3; j++) out.flag(size == null || size.length <= j || size[j] == 0);
            }
            out.string(bone.name());
            for (int i = 0; i < 5; i++) out.flag(false); // visibility and reset flags
            for (float f : bone.pivot().toFloatArray()) out.number(f);
            for (float f : bone.rotate().toFloatArray()) out.number(f);
        }
        var d = source.description;
        out.string(d.identifier);
        out.number(d.textureHeight);
        out.number(d.textureWidth);
        out.number(d.visibleBoundsHeight);
        out.number(d.visibleBoundsWidth);
        out.count(d.visibleBoundsOffset == null ? 0 : d.visibleBoundsOffset.length);
        if (d.visibleBoundsOffset != null) for (var f : d.visibleBoundsOffset) out.number(f);
        out.number(d.ysmHeightScale);
        out.number(d.ysmWidthScale);
        var info = d.ysmExtraInfo;
        if (out.flag(info != null)) {
            out.string(info.name);
            out.string(info.tips);
            out.strings(info.extraAnimationNames);
            out.strings(info.authors);
            out.string(info.license);
            out.flag(info.free);
        }
        // snap2 has no geometry-local variable, initialize or pre-animation lists.
        out.count(0);
        out.count(0);
        out.count(0);
    }

    private static JsonElement field(JsonElement parent, String key) {
        return parent != null && parent.isJsonObject() ? parent.getAsJsonObject().get(key) : null;
    }

    void animation(AnimationFile file, JsonElement source) throws IOException {
        // The 2.x writer used ordered keys here. A track can assign a variable
        // consumed by another track of the same clip, so retain that evaluation order.
        file.animations.sort(Comparator.comparing(a -> a.animationName));
        var animations = field(source, "animations");
        out.count(file.animations.size());
        for (var a : file.animations) {
            var clip = field(animations, a.animationName);
            var bones = field(clip, "bones");
            out.string(a.animationName);
            var seconds = field(clip, "animation_length");
            if (seconds != null && seconds.isJsonPrimitive() && seconds.getAsJsonPrimitive().isNumber())
                out.number(seconds.getAsDouble() * 20);
            else out.number(a.animationLength == Float.MAX_VALUE ? Float.POSITIVE_INFINITY : a.animationLength);
            out.count(switch (a.loop) {
                case LOOP -> 1;
                case PLAY_ONCE -> 2;
                case HOLD_ON_LAST_FRAME -> 3;
            });
            if (a.animTimeUpdate != null) throw new IOException("YSM v3 不支持 anim_time_update，动画 " + a.animationName);
            if (out.flag(a.startDelay != null)) molang(a.startDelay);
            if (out.flag(a.loopDelay != null)) molang(a.loopDelay);
            if (out.flag(a.blendWeight != null)) molang(a.blendWeight);
            if (out.flag(a.overridePreviousAnimation != null)) out.flag(a.overridePreviousAnimation);
            a.boneAnimations.sort(Comparator.comparing(b -> b.boneName));
            out.count(a.boneAnimations.size());
            for (var bone : a.boneAnimations) {
                var track = field(bones, bone.boneName);
                out.string(bone.boneName);
                frames(bone.rotationKeyFrames, field(track, "rotation"));
                frames(bone.positionKeyFrames, field(track, "position"));
                frames(bone.scaleKeyFrames, field(track, "scale"));
            }
            out.count(a.customInstructionKeyframes.size());
            for (var frame : a.customInstructionKeyframes) {
                out.strings(frame.eventData);
                out.number(frame.startTick);
            }
            out.count(a.soundKeyFrames.size());
            for (var frame : a.soundKeyFrames) {
                out.string(frame.eventData);
                out.number(frame.startTick);
            }
        }
    }

    private void molang(UnionValue value) throws IOException {
        switch (value.type) {
            case NONE -> out.count(0);
            case FLOAT -> { out.count(1); out.number(value.floatValue); }
            case STRING -> { out.count(2); out.string(value.stringValue); }
        }
    }

    private void vector(Vector3v v) throws IOException {
        int size = v.components.size();
        if (size != 1 && size != 3) throw new IOException("YSM v3 关键帧分量数量异常");
        for (int i = 0; i < 3; i++) molang(v.components.get(size == 1 ? 0 : i));
    }

    private void frames(BoneKeyFrameList frames, JsonElement source) throws IOException {
        out.count(frames == null ? 0 : frames.keyFrames.size());
        if (frames == null) return;
        // snap2 collapses an omitted mode into linear and rounds seconds before
        // conversion to ticks. V3 keeps NONE distinct and rounds only the final tick.
        var keys = source != null && source.isJsonObject()
            ? source.getAsJsonObject().entrySet().stream()
                .sorted(Comparator.comparingDouble(e -> Float.parseFloat(e.getKey()))).toList()
            : List.<Map.Entry<String, JsonElement>>of();
        int index = 0;
        for (var frame : frames.keyFrames) {
            var key = index < keys.size() ? keys.get(index++) : null;
            var value = key == null ? null : key.getValue();
            var mode = field(value, field(value, "vector") == null ? "lerp_mode" : "easing");
            out.number(key == null ? frame.startTick : Double.parseDouble(key.getKey()) * 20);
            out.count(frame.easingType == EasingType.CATMULLROM ? 2 :
                mode != null && mode.isJsonPrimitive() && "linear".equalsIgnoreCase(mode.getAsString()) ? 1 : 0);
            vector(frame.preValue);
            if (out.flag(frame.postValue != null)) vector(frame.postValue);
        }
    }

    private void instructions(List<String> lines, boolean merge) throws IOException {
        out.strings(merge && lines.size() > 1 ? List.of(String.join("\n", lines)) : lines);
    }

    void controllers(AnimationControllerFile file, boolean merge) throws IOException {
        out.count(file.animationControllers.size());
        for (var controller : file.animationControllers.entrySet()) {
            out.string(controller.getKey());
            out.string(controller.getValue().initialState);
            out.count(controller.getValue().states.size());
            for (var entry : controller.getValue().states.entrySet()) {
                out.string(entry.getKey());
                var state = entry.getValue();
                out.count(state.animations.size());
                for (var a : state.animations) {
                    out.string(a.name);
                    out.string(a.condition);
                }
                out.count(state.transitions.size());
                for (var t : state.transitions) {
                    out.string(t.destStateName);
                    out.string(t.condition);
                }
                instructions(state.onEntry, merge);
                instructions(state.onExit, merge);
                var blend = state.blendTransition;
                if (out.flag(blend.linearLength != null)) out.number(blend.linearLength);
                else {
                    out.count(blend.points.size());
                    for (var point : blend.points.entrySet()) {
                        out.number(point.getKey());
                        out.number(point.getValue());
                    }
                }
                out.flag(state.blendViaShortestPath);
                out.count(state.soundEffects.size());
                for (var sound : state.soundEffects) out.string(sound.effect);
            }
        }
    }
}
