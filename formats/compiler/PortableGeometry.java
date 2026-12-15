package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.parser.pojo.model.*;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;

/** Read the Bedrock fields used by the shared GeoBuilder without using reflection.
 * Geometry math, cube indexing and the wire layout remain the JVM implementations. */
final class PortableGeometry {
    private PortableGeometry() {}

    static String text(JsonObject o, String k, String fallback) {
        return o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsString() : fallback;
    }
    static float number(JsonObject o, String k, float fallback) {
        return o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsFloat() : fallback;
    }
    static boolean flag(JsonObject o, String k) {
        return o.has(k) && o.get(k).isJsonPrimitive() && o.get(k).getAsBoolean();
    }
    static ArrayList<String> strings(JsonObject o, String k) {
        var result = new ArrayList<String>();
        if (o.has(k) && o.get(k).isJsonArray())
            for (var e : o.getAsJsonArray(k)) result.add(e.getAsString());
        return result;
    }
    private static float[] vector(JsonObject o, String key) {
        if (!o.has(key) || o.get(key).isJsonNull()) return null;
        var a = o.getAsJsonArray(key);
        if (a.size() > 4) throw new IllegalArgumentException("无效的几何向量 " + key);
        float[] values = new float[a.size()];
        for (int i = 0; i < values.length; i++) values[i] = a.get(i).getAsFloat();
        return values;
    }
    private static FaceUv face(JsonObject o, String key) {
        if (!o.has(key) || o.get(key).isJsonNull()) return null;
        var json = o.getAsJsonObject(key);
        var result = new FaceUv();
        result.uv = vector(json, "uv");
        result.uvSize = vector(json, "uv_size");
        return result;
    }
    private static Cube cube(JsonObject o) {
        var cube = new Cube();
        cube.inflate = o.has("inflate") && !o.get("inflate").isJsonNull() ? o.get("inflate").getAsFloat() : null;
        cube.mirror = flag(o, "mirror");
        cube.origin = vector(o, "origin");
        cube.pivot = vector(o, "pivot");
        cube.rotation = vector(o, "rotation");
        cube.size = vector(o, "size");
        if (o.has("uv") && !o.get("uv").isJsonNull()) {
            if (o.get("uv").isJsonArray()) cube.uv = CubeUv.box(vector(o, "uv"));
            else {
                var json = o.getAsJsonObject("uv");
                var faces = new UvFaces();
                faces.down = face(json, "down");
                faces.up = face(json, "up");
                faces.east = face(json, "east");
                faces.west = face(json, "west");
                faces.north = face(json, "north");
                faces.south = face(json, "south");
                cube.uv = CubeUv.perFace(faces);
            }
        }
        return cube;
    }
    private static Bone bone(JsonObject o) {
        var bone = new Bone();
        bone.name = text(o, "name", "");
        bone.parent = text(o, "parent", null);
        bone.inflate = number(o, "inflate", 0);
        bone.mirror = flag(o, "mirror");
        bone.debug = flag(o, "debug");
        bone.pivot = vector(o, "pivot");
        bone.rotation = vector(o, "rotation");
        // GeoBuilder writes the optional cube_count only when the author
        // actually supplied a list. Missing and explicitly empty are distinct.
        if (o.has("cubes") && !o.get("cubes").isJsonNull()) {
            bone.cubes = new ArrayList<>();
            for (var c : o.getAsJsonArray("cubes")) bone.cubes.add(cube(c.getAsJsonObject()));
        }
        return bone;
    }
    private static GeometryDescription description(JsonObject o) {
        var result = new GeometryDescription();
        result.identifier = text(o, "identifier", "");
        result.textureWidth = number(o, "texture_width", 0);
        result.textureHeight = number(o, "texture_height", 0);
        result.visibleBoundsWidth = number(o, "visible_bounds_width", 0);
        result.visibleBoundsHeight = number(o, "visible_bounds_height", 0);
        result.visibleBoundsOffset = vector(o, "visible_bounds_offset");
        result.ysmHeightScale = number(o, "ysm_height_scale", .7f);
        result.ysmWidthScale = number(o, "ysm_width_scale", .7f);
        if (o.has("ysm_extra_info") && o.get("ysm_extra_info").isJsonObject()) {
            var info = o.getAsJsonObject("ysm_extra_info");
            var extra = new ExtraInfo();
            extra.name = text(info, "name", "");
            extra.tips = text(info, "tips", "");
            extra.authors = strings(info, "authors");
            extra.extraAnimationNames = strings(info, "extra_animation_names");
            extra.license = text(info, "license", extra.license);
            extra.free = flag(info, "free");
            result.ysmExtraInfo = extra;
        }
        return result;
    }
    static GeoModel read(JsonObject input) {
        var result = new GeoModel();
        JsonArray geometries = input.getAsJsonArray("minecraft:geometry");
        if (geometries == null || geometries.size() == 0) throw new IllegalArgumentException("模型中缺少 minecraft:geometry");
        var json = geometries.get(0).getAsJsonObject();
        var geometry = new Geometry();
        geometry.description = description(json.getAsJsonObject("description"));
        for (var b : json.getAsJsonArray("bones")) geometry.bones.add(bone(b.getAsJsonObject()));
        result.formatVersion = text(input, "format_version", "");
        result.minecraftGeometry = new ArrayList<>();
        result.minecraftGeometry.add(geometry);
        return result;
    }
}
