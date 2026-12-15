package vibeview.core;

import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import com.elfmcys.ysm.proto.mixel.asset.strings.StringDataProto;
import com.elfmcys.ysm.proto.mixel.common.ProgramProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.*;
import com.elfmcys.ysm.natives.image.Image;
import com.elfmcys.ysm.util.ProtoBytes;
import com.elfmcys.ysm.proto.mixel.common.ImageProto;
import com.elfmcys.ysm.proto.mixel.manifest.ManifestProto;

import java.awt.image.BufferedImage;
import java.io.*;
import java.util.*;
import javax.imageio.ImageIO;

public record PreviewBundle(int version, String name, String previewAnimation, String defaultTexture,
                            List<Target> targets, Integer legacyInnerVersion, List<String> authors, Catalog catalog,
                            Map<String,Object> functions, String originVersion, PreviewWheel wheel, int soundCount) {
    public static Map<String,Object> functions(StringDataProto strings) throws Exception {
        var result = new LinkedHashMap<String,Object>();
        for (var function : strings.userFunctions()) {
            result.put(function.name(), PreviewExpression.function(function.body()));
        }
        return result;
    }

    public record Catalog(boolean disableRotation, float widthScale, float heightScale, String background, String foreground,
                          String displayName) {}
    @FunctionalInterface
    public interface Artwork { Image open(ImageProto item) throws IOException; }

    public static Catalog catalog(ManifestProto manifest, Artwork source) {
        var settings = manifest.info().settings();
        var player = manifest.renderTargets().stream().filter(target -> "player".equals(target.targetId()))
            .findFirst().orElseThrow().settings();
        // CatalogModelMetadata uses the selected language, or en_us if the file
        // is absent. Leave the manifest name intact for inspection and export.
        String displayName = null;
        if (manifest.info().hasMetadata() && !manifest.info().metadataUnsafe().name().isBlank()) {
            for (var language : manifest.info().languageFiles()) {
                if ("zh_cn".equals(language.locale())) {
                    displayName = language.entries().get("metadata.name");
                    break;
                }
                if ("en_us".equals(language.locale())) displayName = language.entries().get("metadata.name");
            }
        }
        return new Catalog(settings.disablePreviewRotation(),player.widthScale(),player.heightScale(),
            settings.hasGuiBackground() ? artwork(settings.guiBackgroundUnsafe(),source) : null,
            settings.hasGuiForeground() ? artwork(settings.guiForegroundUnsafe(),source) : null,displayName);
    }

    private static String artwork(ImageProto item, Artwork source) {
        try (var image = source.open(item)) {
            return image == null ? null : png(image);
        } catch (IOException | RuntimeException missing) {
            // Broken optional card art must not prevent opening the model.
            return null;
        }
    }

    public record Target(String id, String kind, List<String> matches, boolean forceCulling, Map<String, String> textures, Map<String,List<Bone>> geometry,
                         Map<String,Clip> animations, Map<String,AnimationController> controllers, PhysicsSource physics) {}
    public record AnimationController(String initialState, Map<String,ControllerState> states) {}
    public record ControllerState(List<AnimationReference> animations, List<Transition> transitions,
                                  List<Object> onEntry, List<Object> onExit,
                                  Float blendTransition, List<BlendPoint> blendPoints, List<String> soundEffects) {}
    public record AnimationReference(String name, Object condition) {}
    public record Transition(String target, Object condition) {}
    public record BlendPoint(float time, float value) {}
    public record Bone(String name, String parent, float[] pivot, float[] rotation, List<Cube> cubes) {}
    public record Cube(float[] pos, float[] uv, int[] pi, int[] ui) {}
    public record Frame(double time, List<Object> pre, List<Object> post, boolean smooth) {}
    public record TimelineFrame(float time, List<Object> programs) {}
    public record SoundFrame(float time, String effect) {}
    public record Clip(float duration, boolean loop, boolean hold, Object blendWeight, Map<String,Map<String,List<Frame>>> bones,
                       List<TimelineFrame> timeline, List<SoundFrame> soundEffects) {}

    public static Target target(String id, boolean forceCulling, Map<String,String> textures, ModelDataProto model)
        throws Exception {
        return target(id, forceCulling, textures, model, null, "player", List.of());
    }

    public static Target target(String id, boolean forceCulling, Map<String,String> textures, ModelDataProto model,
                           PhysicsSource physics, String kind, List<String> matches) throws Exception {
        var geometry = new LinkedHashMap<String,List<Bone>>();
        for (var entry : model.geoModels().object2ObjectEntrySet()) {
            var geo = GeoModelProto.parseFrom(ProtoBytes.copy(entry.getValue()));
            var cubes = CubesProto.parseFrom(ProtoBytes.copy(geo.cubes())).cubesLegacy();
            var bones = new ArrayList<Bone>();
            int offset = 0;
            for (var bone : geo.bones()) {
                var mesh = new ArrayList<Cube>();
                for (int i = 0; i < bone.cubeCount().orElse(0); i++) {
                    var cube = cubes.get(offset++);
                    mesh.add(new Cube(cube.pos().toFloatArray(), cube.uv().toFloatArray(),
                        cube.posIndices().toIntArray(), cube.uvIndices().toIntArray()));
                }
                var pivot = bone.pivot().toFloatArray();
                for (int i = 0; i < pivot.length; i++) pivot[i] /= 16;
                bones.add(new Bone(bone.name(), bone.parent().orElse(""), pivot, bone.rotate().toFloatArray(), mesh));
            }
            if (offset != cubes.size()) throw new IOException("Unassigned cubes in " + entry.getKey());
            geometry.put(entry.getKey(), bones);
        }
        var clips = new LinkedHashMap<String,Clip>();
        for (var file : model.animationFiles().object2ObjectEntrySet()) {
            for (var animation : file.getValue().animations()) {
                var bones = new LinkedHashMap<String,Map<String,List<Frame>>>();
                for (var bone : animation.boneAnimations()) {
                    var tracks = new LinkedHashMap<String,List<Frame>>();
                    track(tracks, "rotation", bone.rotation());
                    track(tracks, "position", bone.position());
                    track(tracks, "scale", bone.scale());
                    bones.put(bone.boneName(), tracks);
                }
                var timeline = new ArrayList<TimelineFrame>();
                for (var frame : animation.instructionKeyframes()) {
                    var tick = frame.startTick();
                    if (Float.isFinite(tick) && tick >= 0 && !frame.programs().isEmpty()) {
                        timeline.add(new TimelineFrame(tick / 20f, PreviewExpression.instructions(frame.programs())));
                    }
                }
                timeline.sort(Comparator.comparingDouble(TimelineFrame::time));
                var sounds = new ArrayList<SoundFrame>();
                for (var frame : animation.soundKeyframes()) {
                    var tick = frame.startTick();
                    if (Float.isFinite(tick) && tick >= 0 && !frame.data().isBlank())
                        sounds.add(new SoundFrame(tick / 20f, frame.data()));
                }
                sounds.sort(Comparator.comparingDouble(SoundFrame::time));
                clips.put(file.getKey() + "/" + animation.name(), new Clip(duration(animation.length(), bones),
                    animation.loopUnsafe() == LoopType.LOOP, animation.loopUnsafe() == LoopType.HOLD_ON_LAST_FRAME,
                    animation.hasBlendWeight() ? previewValue(animation.blendWeightUnsafe()) : null, bones, timeline, sounds));
            }
        }
        var controllers = new LinkedHashMap<String,AnimationController>();
        for (var file : model.animationControllers().values()) {
            for (var controller : file.controllers()) {
                var states = new LinkedHashMap<String,ControllerState>();
                for (var state : controller.states()) states.put(state.name(), controllerState(state));
                controllers.put(controller.name(), new AnimationController(controller.defaultState().orElse("default"), states));
            }
        }
        return new Target(id, kind.toLowerCase(Locale.ROOT), List.copyOf(matches), forceCulling, textures, geometry, clips, controllers, physics);
    }

    private static Object condition(ProgramProto program, int fallback) throws Exception {
        if (!program.hasPayload() || (program.hasSource() && program.source().isBlank())) return fallback;
        return PreviewExpression.read(program);
    }

    private static ControllerState controllerState(StateProto state) throws Exception {
        var animations = new ArrayList<AnimationReference>();
        for (var animation : state.animations())
            animations.add(new AnimationReference(animation.name(), condition(animation.condition(), 1)));
        var transitions = new ArrayList<Transition>();
        for (var transition : state.transitions())
            transitions.add(new Transition(transition.dst(), condition(transition.condition(), 0)));
        Float duration = null;
        List<BlendPoint> points = null;
        if (state.hasBlendTransition()) {
            var blend = state.blendTransition().orElseThrow();
            if (blend.hasLinearLength()) {
                if (Float.isFinite(blend.linearLengthUnsafe())) duration = Math.max(0, blend.linearLengthUnsafe());
            } else if (blend.points().size() >= 2) {
                var curve = blend.points().stream()
                    .filter(point -> Float.isFinite(point.key()) && point.key() >= 0 && Float.isFinite(point.value_()))
                    .map(point -> new BlendPoint(point.key(), point.value_()))
                    .sorted(Comparator.comparingDouble(BlendPoint::time)).toList();
                if (curve.size() >= 2) {
                    points = curve;
                    duration = points.get(points.size() - 1).time();
                }
            }
        }
        return new ControllerState(animations, transitions, PreviewExpression.instructions(state.onEntry()),
            PreviewExpression.instructions(state.onExit()), duration, points,
            state.soundEffects().stream().filter(effect -> !effect.isBlank()).toList());
    }

    private static float duration(float ticks, Map<String,Map<String,List<Frame>>> bones) {
        if (Float.isFinite(ticks) && ticks >= 0 && ticks < Float.MAX_VALUE) return ticks / 20f;
        // YSM uses the last bone key or Float.MAX_VALUE for an unbounded clip.
        // The preview represents an unbounded clock with duration zero.
        return (float) bones.values().stream().flatMap(tracks -> tracks.values().stream())
            .flatMap(List::stream).mapToDouble(Frame::time).filter(Double::isFinite).max().orElse(0);
    }

    private static void track(Map<String,List<Frame>> tracks, String name, List<BoneKeyFrameProto> source) throws Exception {
        if (source.isEmpty()) return;
        var frames = new ArrayList<Frame>();
        for (var frame : source) frames.add(new Frame(frame.startTick()/20.0, values(frame.pre()),
            values(frame.post()), frame.easingType() == EasingType.CATMULLROM));
        tracks.put(name, frames);
    }

    private static List<Object> values(List<ExpressionValueProto> values) throws Exception {
        var result = new ArrayList<>();
        for (var value : values) result.add(previewValue(value));
        return result;
    }

    private static Object previewValue(ExpressionValueProto value) throws Exception {
        return value.hasNum() ? value.num() : PreviewExpression.read(value.program());
    }

    public static String png(Image image) throws IOException {
        var output = new BufferedImage(image.width(), image.height(), BufferedImage.TYPE_INT_ARGB);
        try (var pixels = image.decodeToBuffer()) {
            var rgba = pixels.nio();
            int[] row = new int[image.width()];
            for (int y = 0; y < image.height(); y++) {
                for (int x = 0; x < row.length; x++) {
                    int rgb = ((rgba.get() & 255) << 16) | ((rgba.get() & 255) << 8) | (rgba.get() & 255);
                    row[x] = (rgba.get() << 24) | rgb;
                }
                output.setRGB(0, y, row.length, 1, row, 0, row.length);
            }
        }
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(output, "png", bytes);
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(bytes.toByteArray());
    }
}

