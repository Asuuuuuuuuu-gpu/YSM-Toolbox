import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.google.gson.*;
import java.util.ArrayList;
import java.util.Base64;
import org.teavm.jso.JSExport;

/** JSON boundary only. Validation and compilation live in PhysicsCompiler. */
public final class PortableCompiler {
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
                    vector(b.get("pivot")), vector(b.get("rotation"))));
            }
            var request = new PhysicsCompiler.Request(bones,
                input.has("json") ? input.get("json").getAsString() : null,
                input.has("compiled") ? input.get("compiled").getAsString() : null);
            if (input.has("export") && input.get("export").getAsBoolean()) {
                out.addProperty("data", Base64.getEncoder().encodeToString(PhysicsCompiler.encode(request)));
                return out.toString();
            }
            var asset = PhysicsCompiler.compile(request);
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
