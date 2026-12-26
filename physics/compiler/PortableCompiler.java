import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.google.gson.*;
import java.util.ArrayList;
import java.util.Base64;
import org.teavm.jso.JSExport;
import org.teavm.jso.typedarrays.Float32Array;
import com.elfmcys.ysm.expression.frontend.MolangNames;
import vibeview.core.PreviewPrograms;

/** JSON boundary only. Validation and compilation live in PhysicsCompiler. */
public final class PortableCompiler {
    // One dedicated Worker per world. Export-only requests do not bind a plan.
    private static PhysicsCompiler.Parameters parameters;
    private static float[] expanded;

    @JSExport
    public static void setPhysicsDigest(MolangNames.Digest digest) {
        MolangNames.install(digest);
    }

    @JSExport
    public static boolean expandPhysics(Float32Array source, Float32Array slots) {
        if (source.getLength() != parameters.inputs() || slots.getLength() != expanded.length)
            throw new IllegalArgumentException("物理参数帧大小错误");
        if (!parameters.expand(source.toJavaArray(), 0, expanded, 0)) return false;
        for (int i = 0; i < expanded.length; i++) slots.set(i, expanded[i]);
        return true;
    }
    private static float[] vector(JsonElement element) {
        JsonArray a = element.getAsJsonArray();
        if (a.size() != 3) throw new IllegalArgumentException("物理骨骼缺少绑定姿势");
        return new float[]{a.get(0).getAsFloat(), a.get(1).getAsFloat(), a.get(2).getAsFloat()};
    }

    @JSExport
    public static String compilePhysics(String text) {
        // Avoid JVM-only formatting and memory helpers in JOML.
        System.setProperty("joml.format", "false");
        System.setProperty("joml.nounsafe", "true");
        var out = new JsonObject();
        try {
            var input = JsonParser.parseString(text).getAsJsonObject();
            var bones = new ArrayList<PhysicsCompiler.Bone>();
            for (var bone : input.getAsJsonArray("bones")) {
                var b = bone.getAsJsonObject();
                bones.add(new PhysicsCompiler.Bone(b.get("name").getAsString(),
                    b.has("parent") ? b.get("parent").getAsString() : "",
                    vector(b.get("pivot")), vector(b.get("rotation")),
                    b.has("center") ? vector(b.get("center")) : null));
            }
            var request = new PhysicsCompiler.Request(bones,
                input.has("json") ? input.get("json").getAsString() : null,
                input.has("compiled") ? input.get("compiled").getAsString() : null);
            if (input.has("export") && input.get("export").getAsBoolean()) {
                out.addProperty("data", Base64.getEncoder().encodeToString(PhysicsCompiler.encode(request)));
                return out.toString();
            }
            var asset = PhysicsCompiler.compile(request);
            parameters = asset.parameters();
            expanded = new float[parameters.slots()];
            out.addProperty("slots", parameters.slots());
            var sources = new JsonArray();
            for (var source : asset.sources()) {
                var item = new JsonObject();
                item.addProperty("initial", source.initial());
                item.addProperty("quantity", source.quantity());
                var value = PreviewPrograms.read(source.program(), "read");
                if (value instanceof java.util.Map<?,?> map) {
                    var encoded = new JsonObject();
                    encoded.addProperty("format", (Number)map.get("format"));
                    encoded.addProperty("bytecode", (String)map.get("bytecode"));
                    item.add("value", encoded);
                } else item.addProperty("value", (String)value);
                sources.add(item);
            }
            if (sources.size() > 0) out.add("sources", sources);
            var names = new JsonArray();
            for (var name : asset.names()) names.add(name);
            out.add("names", names);
            out.addProperty("spec", Base64.getEncoder().encodeToString(asset.spec()));
            out.addProperty("dynamic", asset.dynamic());
            out.addProperty("bodies", asset.bodies());
            out.addProperty("joints", asset.joints());
            out.addProperty("distances", asset.distances());
            var unanchored = new JsonArray();
            for (int i : asset.unanchored()) unanchored.add(i);
            out.add("unanchored", unanchored);
        } catch (Exception e) {
            out.addProperty("error", e.getMessage() == null ? e.toString() : e.getMessage());
        }
        return out.toString();
    }
}
