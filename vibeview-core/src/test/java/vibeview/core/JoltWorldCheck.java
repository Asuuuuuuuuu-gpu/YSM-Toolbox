package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.elfmcys.ysm.format.parser.PhysicsTestPayload;
import com.elfmcys.quickbuf.ProtoSource;
import com.google.gson.JsonParser;
import java.util.Arrays;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.ArrayList;
import java.util.zip.ZipFile;

public final class JoltWorldCheck {
    private static final String SIMPLE = """
        {"chains":[{"root_bone":"hair","endpoint_offset":[0,-0.25,0],"radius":0.025,"limit_angle":55}],
         "colliders":[{"bone":"head","local_position":[0,0.22,0],"shape":{"type":"SPHERE","radius":0.10}}]}
        """;

    private static String text(ZipFile zip, String name) throws Exception {
        try (var in = zip.getInputStream(zip.getEntry(name))) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static float[] vector(com.google.gson.JsonObject bone, String key, boolean angles) {
        float[] v = new float[3];
        // GeoBuilder mirrors the default vector too. Preserve its signed
        // zeros when comparing the serialized spec against a real MXC.
        var raw = bone.getAsJsonArray(key);
        for (int i = 0; i < 3; i++) {
            float a = raw == null ? 0f : raw.get(i).getAsFloat();
            v[i] = angles ? (float)Math.toRadians(i == 2 ? a : -a) : (i == 0 ? -a : a) / 16;
        }
        return v;
    }

    static PhysicsCompiler.Request sample(String file) throws Exception {
        try (var zip = new ZipFile(file)) {
            var player = JsonParser.parseString(text(zip,"ysm.json")).getAsJsonObject()
                .getAsJsonObject("files").getAsJsonObject("player");
            var physics = text(zip, player.get("physics").getAsString());
            var raw = JsonParser.parseString(text(zip, player.getAsJsonObject("model").get("main").getAsString()));
            var bones = new ArrayList<PhysicsCompiler.Bone>();
            for (var item : raw.getAsJsonObject().getAsJsonArray("minecraft:geometry").get(0)
                .getAsJsonObject().getAsJsonArray("bones")) {
                var b = item.getAsJsonObject();
                bones.add(new PhysicsCompiler.Bone(b.get("name").getAsString(),
                    b.has("parent") ? b.get("parent").getAsString() : "",
                    vector(b,"pivot",false),vector(b,"rotation",true)));
            }
            return new PhysicsCompiler.Request(bones,physics,null);
        }
    }

    public static void main(String[] args) throws Exception {
        System.load(Path.of(args[0]).toRealPath().toString());
        var simple = List.of(new PhysicsCompiler.Bone("hair","head",new float[3],new float[3]),
            new PhysicsCompiler.Bone("head","",new float[3],new float[3]));
        var request = new PhysicsCompiler.Request(simple, SIMPLE, null);
        check(request);
        JoltContractCheck.check(request);
        PhysicsServiceCheck.check(Path.of(args[0]), request);
        try {
            PhysicsCompiler.compile(new PhysicsCompiler.Request(simple,SIMPLE.replace("hair","missing"),null));
            throw new AssertionError("Accepted missing root");
        } catch(java.io.IOException expected) { /* invalid input was rejected by the upstream parser */ }
        if (args.length > 1) {
            var external = sample(args[1]);
            check(external);
            JoltTraceCheck.check(external, Path.of(args[1]), args.length > 2 ? Path.of(args[2]) : null);
        }
    }

    private static void check(PhysicsCompiler.Request request) throws Exception {
        var asset = PhysicsCompiler.compile(request);
        var source = ProtoSource.newInstance(PhysicsTestPayload.model(request));
        var embedded = PhysicsSource.fromModel(source);
        if (source.getTotalBytesRead() != 0 || embedded == null) throw new AssertionError("Lost ModelData field");
        var fromProto = PhysicsCompiler.compile(new PhysicsCompiler.Request(request.bones(),null,embedded.compiled()));
        if (!Arrays.equals(asset.spec(), fromProto.spec())) throw new AssertionError("Raw and protobuf specs differ");
        System.out.printf("Jolt: %d bones, %d dynamic, %d bodies, %d joints, %d links%n",
            asset.names().size(), asset.dynamic(), asset.bodies(), asset.joints(), asset.distances());
        try (var world = new JoltWorld("test", asset)) {
            var frame = new JoltTestFrame(world, request);
            double peak = 0, tail = 0, rest = 0;
            if (request.json().equals(SIMPLE) && (world.info.dynamic()[0] != 1 || !"head".equals(asset.names().get(0))))
                throw new AssertionError("Bone preorder mismatch");
            for (int i = 0; i <= 300; i++) {
                float x = i >= 90 && i < 150 ? (float) (.18 * Math.sin((i - 90) * Math.PI / 10)) : 0;
                var result = frame.step(i == 0 || i == 300 ? 0 : 1f / 60, x, 0, 0, true);
                double angle = 0;
                for (int k = 6; k < frame.debugStart; k += 7)
                    angle = Math.max(angle, Math.toDegrees(2 * Math.acos(Math.min(1, Math.abs(result[k])))));
                if (i == 300) frame.expectReset(result);
                if (i >= 70 && i < 90) rest = Math.max(rest, angle);
                if (i >= 90 && i < 150) peak = Math.max(peak, angle);
                if (i >= 270 && i < 300) tail = Math.max(tail, angle);
            }
            System.out.printf(java.util.Locale.ROOT, "Rest %.2f degrees, peak %.2f degrees, tail %.2f degrees%n", rest, peak, tail);
            if (!(peak > rest + 2 && tail < peak - 2)) throw new AssertionError("Drag or damping failed");
        }
    }
}
