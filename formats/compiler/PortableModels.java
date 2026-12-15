package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.expression.frontend.MolangFrontend;
import com.elfmcys.ysm.expression.frontend.MolangNames;
import com.elfmcys.ysm.format.parser.pojo.animation.AnimationFile;
import com.elfmcys.ysm.proto.mixel.common.ProgramProto;
import com.elfmcys.ysm.util.ProtoUtil;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Map;
import org.teavm.jso.JSExport;
import static vibeview.web.Decimal.decimal;
import vibeview.core.PreviewPrograms;

/** Pure array/JSON boundary. Both targets call YSM's parser, bytecode frontend
 * and timeline compiler. No game class loading, reflection or filesystem. */
public final class PortableModels {
    private static final MolangFrontend FRONTEND = new MolangFrontend();

    @JSExport
    public static void setDigest(MolangNames.Digest digest) {
        MolangNames.install(digest);
    }

    private static void error(JsonObject out, Exception e) {
        out.addProperty("error", e.getMessage() == null ? e.toString() : e.getMessage());
    }

    static JsonElement numbers(JsonElement element, int depth, boolean precise) {
        if (depth > 128) throw new IllegalArgumentException("动画嵌套过深");
        if (element.isJsonPrimitive() && element.getAsJsonPrimitive().isNumber())
            return new JsonPrimitive(decimal(element.getAsString(), precise));
        if (element.isJsonArray()) {
            var list = element.getAsJsonArray();
            for (int i = 0; i < list.size(); ++i) list.set(i, numbers(list.get(i), depth + 1, precise));
        } else if (element.isJsonObject()) {
            for (var entry : element.getAsJsonObject().entrySet())
                entry.setValue(numbers(entry.getValue(), depth + 1, precise));
        }
        return element;
    }

    @JSExport
    public static String geometryData(String input, boolean v3) {
        var out = new JsonObject();
        try {
            var raw = PortableGeometry.read(numbers(JsonParser.parseString(input), 0, false).getAsJsonObject());
            var built = GeoBuilder.build(raw);
            byte[] payload;
            if (v3) {
                var binary = new V3Data();
                new V3ModelData(binary).geometry(raw, built);
                var buffer = binary.payload();
                payload = new byte[buffer.remaining()];
                buffer.get(payload);
            } else payload = ProtoUtil.serializeToArray(built.model);
            out.addProperty("data", Base64.getEncoder().encodeToString(payload));
            out.addProperty("bones", built.stats.bones);
            out.addProperty("cubes", built.stats.cubes);
            out.addProperty("faces", built.stats.faces);
            out.addProperty("heightScale", built.heightScale);
            out.addProperty("widthScale", built.widthScale);
        } catch (Exception e) { error(out, e); }
        return out.toString();
    }

    @JSExport
    public static String controllerData(String input, boolean merge, boolean historical, boolean v3) {
        var out = new JsonObject();
        try {
            var file = PortableControllers.read(JsonParser.parseString(input).getAsJsonObject());
            var errors = new JsonArray();
            byte[] payload;
            if (v3) {
                var binary = new V3Data();
                new V3ModelData(binary).controllers(file, merge);
                var buffer = binary.payload();
                payload = new byte[buffer.remaining()];
                buffer.get(payload);
            } else {
                var model = AnimationControllerBuilder.build(file, FRONTEND, "controller", historical, merge,
                    f -> errors.add(f.toString()));
                payload = ProtoUtil.serializeToArray(model);
            }
            out.addProperty("data", Base64.getEncoder().encodeToString(payload));
            out.add("warnings", errors);
        } catch (Exception e) { error(out, e); }
        return out.toString();
    }

    @JSExport
    public static String animationData(String input, boolean merge, boolean historical, boolean v3) {
        var out = new JsonObject();
        try {
            var json = numbers(JsonParser.parseString(input), 0, v3);
            var file = new AnimationFile.Adapter(merge).deserialize(json, null, null);
            var errors = new JsonArray();
            byte[] payload;
            if (v3) {
                var binary = new V3Data();
                new V3ModelData(binary).animation(file, json);
                var buffer = binary.payload();
                payload = new byte[buffer.remaining()];
                buffer.get(payload);
            } else {
                var model = AnimationBuilder.build(file, FRONTEND, "animation", historical, f -> errors.add(f.toString()));
                payload = ProtoUtil.serializeToArray(model);
            }
            out.addProperty("data", Base64.getEncoder().encodeToString(payload));
            out.add("warnings", errors);
        } catch (Exception e) { error(out, e); }
        return out.toString();
    }

    @JSExport
    public static String encodePrograms(String input, boolean historical) {
        var out = new JsonObject();
        try {
            var result = new JsonArray();
            var errors = new JsonArray();
            for (var raw : JsonParser.parseString(input).getAsJsonArray()) {
                var entry = raw.getAsJsonArray();
                var mode = entry.get(0).getAsString();
                var values = new JsonArray();
                if ("lines".equals(mode)) {
                    var lines = new ArrayList<String>();
                    for (var line : entry.get(1).getAsJsonArray()) lines.add(line.getAsString());
                    for (var program : FrontendPrograms.compileInstructions(FRONTEND, lines, historical, "instruction",
                        f -> errors.add(f.toString()))) values.add(encode(program));
                } else {
                    values.add(encode(FrontendPrograms.compile(FRONTEND, entry.get(1).getAsString(),
                        MolangFrontend.SourceMode.valueOf(mode), "expression", f -> errors.add(f.toString()))));
                }
                result.add(values);
            }
            out.add("data", result);
            out.add("warnings", errors);
        } catch (Exception e) { error(out, e); }
        return out.toString();
    }

    private static String encode(ProgramProto program) throws Exception {
        return Base64.getEncoder().encodeToString(ProtoUtil.serializeToArray(program));
    }

    @JSExport
    public static String roamingFields(String input) {
        var out = new JsonObject();
        try {
            var fields = new java.util.TreeSet<String>();
            for (var raw : JsonParser.parseString(input).getAsJsonArray()) {
                var program = ProgramProto.parseFrom(Base64.getDecoder().decode(raw.getAsString()));
                PreviewPrograms.collect(program, fields);
            }
            var result = new JsonArray();
            for (var name : fields) result.add(name);
            out.add("data", result);
        } catch (Exception e) { error(out, e); }
        return out.toString();
    }

    @JSExport
    public static String decodePrograms(String input) {
        var out = new JsonObject();
        try {
            var result = new JsonArray();
            for (var raw : JsonParser.parseString(input).getAsJsonArray()) {
                var entry = raw.getAsJsonArray();
                var program = ProgramProto.parseFrom(Base64.getDecoder().decode(entry.get(1).getAsString()));
                Object value = PreviewPrograms.read(program, entry.get(0).getAsString());
                if (value instanceof Map<?,?> map) {
                    var encoded = new JsonObject();
                    encoded.addProperty("format", (Number)map.get("format"));
                    encoded.addProperty("bytecode", (String)map.get("bytecode"));
                    result.add(encoded);
                } else result.add((String)value);
            }
            out.add("data", result);
        } catch (Exception e) { error(out, e); }
        return out.toString();
    }
}
