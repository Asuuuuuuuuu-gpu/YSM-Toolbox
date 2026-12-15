package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import java.io.IOException;
import java.util.List;

/** Small controlled experiments in the actual upstream compiler and solver. */
final class JoltContractCheck {
    private static final String DISTANCE = """
        {"rigid_bodies":[
          {"name":"anchor","mode":"MODE_0_BONE","bone":"head","shape":{"type":"NONE"}},
          {"name":"bob","mode":"MODE_1_PHYSICS","bone":"hair","mass":0.2,
           "shape":{"type":"SPHERE","radius":0.035}}],
         "distance_joints":[{"body_a":"anchor","body_b":"bob","min_distance":0.1,"max_distance":0.25}]}
        """;
    private static final String COLLISION = """
        {"rigid_bodies":[
          {"name":"floor","mode":"MODE_0_BONE","bone":"head","local_position":[0,-0.05,0],
           "shape":{"type":"BOX","half_extents":[0.5,0.05,0.5]},"collision_group":3},
          {"name":"wall","mode":"MODE_0_BONE","bone":"head","local_position":[0.45,0.1,0],
           "shape":{"type":"CAPSULE","radius":0.04,"half_height":0.12}},
          {"name":"ball","mode":"MODE_1_PHYSICS","bone":"hair","mass":1,
           "shape":{"type":"SPHERE","radius":0.05},"non_collision_mask":0}]}
        """;
    private static final String LACE = """
        {"chains":[
           {"root_bone":"L","endpoint_offset":[0,-0.12,0],"radius":0.02},
           {"root_bone":"R","endpoint_offset":[0,-0.12,0],"radius":0.02}],
         "chain_links":[{"chains":["L","R"],"start_depth":0,"shear":true,"hard_limit":true}]}
        """;

    private static PhysicsCompiler.Bone bone(String name, String parent, float x, float y) {
        return new PhysicsCompiler.Bone(name, parent, new float[]{x, y, 0}, new float[3]);
    }

    private static PhysicsCompiler.Request pair(String json, float y) {
        return new PhysicsCompiler.Request(List.of(bone("head", "", 0, 0), bone("hair", "head", 0, y)), json, null);
    }

    static void check(PhysicsCompiler.Request simple) throws Exception {
        discontinuities(simple);
        translation();
        hiding(simple);
        distance();
        lace();
        for (int fps : new int[]{30, 60, 120}) {
            float supported = drop(COLLISION, fps);
            float falling = drop(COLLISION.replace("mask\":0", "mask\":8"), fps);
            if (Math.abs(supported - .05f) > .025 || falling >= -1)
                throw new AssertionError("Unexpected collision mask behavior " + supported + " / " + falling);
            System.out.printf(java.util.Locale.ROOT, "Collision at %d fps: supported y=%.4f m, masked y=%.4f m%n",
                fps, supported, falling);
        }
    }

    // A free body in zero gravity remains at its world-space starting point.
    // Its local delta should exactly oppose the root's XYZ movement without yaw.
    private static void translation() throws Exception {
        var request = pair("""
            {"gravity":[0,0,0],"rigid_bodies":[
                {"mode":"MODE_1_PHYSICS","bone":"hair","mass":1,"shape":{"type":"SPHERE","radius":0.1}}
            ]}
            """, 0);
        var asset = PhysicsCompiler.compile(request);
        try (var moving = new JoltWorld("moving", asset); var still = new JoltWorld("still", asset)) {
            var a = new JoltTestFrame(moving, request);
            var b = new JoltTestFrame(still, request);
            a.step();
            b.step();
            // Cross the upstream 64 m origin rebase and 16 m multiple times in small steps.
            for (int tick = 1; tick <= 520; tick++) {
                float x = tick * .125f;
                float y = tick % 4 * .0625f;
                float z = -(tick % 8) * .125f;
                var result = a.step(1f / 60, x, y, z, false);
                if (Math.abs(result[0] + x) > 1e-5 || Math.abs(result[1] + y) > 1e-5 || Math.abs(result[2] + z) > 1e-5)
                    throw new AssertionError("Unexpected translation at " + tick);
                if (result[3] != 0 || result[4] != 0 || result[5] != 0 || Math.abs(result[6]) != 1)
                    throw new AssertionError("Translation rotated the root");
                b.expectReset(b.step());
            }
        }
    }

    private static void discontinuities(PhysicsCompiler.Request request) throws Exception {
        var world = new JoltWorld("reset", PhysicsCompiler.compile(request));
        var f = new JoltTestFrame(world, request);
        try (world) {
            f.expectReset(f.step());
            displaced(f.step(1f / 60, .18f, 0, 0, false));
            f.expectReset(f.step(1f / 60, .18f, 16, 0, false));
            displaced(f.step(1f / 60, .18f, 16, .18f, false));
            // The threshold uses the full 3D displacement, not one axis or distance from origin.
            f.expectReset(f.step(1f / 60, 10, 26, 10, false));
            displaced(f.step(.249f, 10.18f, 26, 10, false));
            f.expectReset(f.step(.25f, 10, 26, 10, false));
            f.expectReset(f.step(0, 0, 0, 0, false));
            invalid(f, f.attribute("head", 6), -1, "负缩放", "head");
            invalid(f, f.attribute("hair", 7), .009f, "范围", "hair");
            invalid(f, f.attribute("hair", 8), 101, "范围", "hair");
            invalid(f, f.attribute("hair", 3), Float.NaN, "非有限数值", "hair");
            invalid(f, 1, Float.POSITIVE_INFINITY, "非有限数值", "");
            invalid(f, 0, -.1f, "步长", "");
            // Two legal individual scales can produce an illegal cumulative scale.
            f.data.put(f.attribute("head", 6), .02f);
            invalid(f, f.attribute("hair", 6), .1f, "范围", "hair");
        }
        world.close();
        try {
            f.step();
            throw new AssertionError("Used a released world");
        } catch (IOException expected) {
            if (!expected.getMessage().contains("已关闭")) throw expected;
        }
    }

    private static void invalid(JoltTestFrame f, int index, float bad, String reason, String bone) throws IOException {
        f.step(1f / 60, .12f, .05f, 0, false);
        float old = f.data.get(index);
        f.data.put(index, bad);
        try {
            f.world.step(f.bytes);
            throw new AssertionError("Accepted " + bad + " at " + index);
        } catch (JoltWorld.InvalidFrame expected) {
            if (!expected.getMessage().contains(reason) || !expected.getMessage().contains(bone)) throw expected;
        }
        f.data.put(index, old);
        f.expectReset(f.step());
    }

    private static void displaced(float[] out) {
        if (Math.abs(out[3]) + Math.abs(out[4]) + Math.abs(out[5]) < .001)
            throw new AssertionError("Expected a physical response, got a reset");
    }

    private static int visible(JoltTestFrame frame, float[] out) {
        int count = 0;
        for (int p = frame.debugStart; p < out.length; p += 11) if (out[p] != 0) count++;
        return count;
    }

    private static void hiding(PhysicsCompiler.Request request) throws Exception {
        try (var world = new JoltWorld("hide", PhysicsCompiler.compile(request))) {
            var f = new JoltTestFrame(world, request);
            if (visible(f, f.step()) != 2) throw new AssertionError("Missing initial shapes");
            int parent = f.attribute("head", 0);
            f.data.put(parent + 6, 0);
            var zero = f.step();
            if (visible(f, zero) != 0) throw new AssertionError("Zero-scale subtree not disabled");
            f.expectReset(zero);
            f.data.put(parent + 6, 1);
            if (visible(f, f.step()) != 2) throw new AssertionError("Shapes not resumed after zero scale");
            f.data.put(parent + 9, 1);
            if (visible(f, f.step()) != 2) throw new AssertionError("Hiding cubes incorrectly hid the subtree");
            f.data.put(parent + 10, 1);
            if (visible(f, f.step()) != 0) throw new AssertionError("Hidden subtree still collides");
            invalid(f, parent + 6, -.5f, "负缩放", "head");
            f.data.put(parent + 9, 0).put(parent + 10, 0);
            f.data.put(parent + 6, 2).put(parent + 7, 4);
            var scaled = f.step();
            if (visible(f, scaled) != 2) throw new AssertionError("Allowed Mode 0/2 stretch rejected");
            for (int p = f.debugStart; p < scaled.length; p += 11) {
                if (scaled[p] == 1 && Math.abs(scaled[p + 1] - .2) > 1e-5)
                    throw new AssertionError("Expected cbrt(2*4*1) scale");
            }
        }
    }

    private static void distance() throws Exception {
        var request = pair(DISTANCE, -.15f);
        var asset = PhysicsCompiler.compile(request);
        if (asset.distances() != 1 || asset.joints() != 0) throw new AssertionError("Distance joint lost");
        try (var world = new JoltWorld("tether", asset)) {
            var f = new JoltTestFrame(world, request);
            var sample = f.step();
            for (int i = 0; i < 120; i++) sample = f.step();
            float y = sample[f.debugStart + 11 + 5];
            if (Math.abs(y + .25f) > .01) throw new AssertionError("Broken hard distance limit " + y);
            if (Math.abs(sample[1] + .10f) > .01) throw new AssertionError("Wrong Mode 1 translation");
            System.out.printf(java.util.Locale.ROOT, "Hard distance limit 0.25 m: measured %.4f m%n", -y);
            invalid(f, f.attribute("head", 6), 2, "等比", "head");
        }
    }

    private static void lace() throws Exception {
        var request = new PhysicsCompiler.Request(List.of(
            bone("head", "", 0, 0),
            bone("L", "head", -.12f, 0), bone("L2", "L", -.12f, -.12f),
            bone("R", "head", .12f, 0), bone("R2", "R", .12f, -.12f)), LACE, null);
        var asset = PhysicsCompiler.compile(request);
        if (asset.distances() != 4 || asset.joints() != 4)
            throw new AssertionError("Missing cross-links " + asset.distances() + " / " + asset.joints());
        try (var world = new JoltWorld("lace", asset)) {
            var f = new JoltTestFrame(world, request);
            f.step();
            for (int i = 0; i < 120; i++) f.step(1f / 60, (float) Math.sin(i * .24) * .18f, 0, 0, false);
        }
    }

    private static float drop(String json, int fps) throws Exception {
        var request = pair(json, .45f);
        try (var world = new JoltWorld("drop", PhysicsCompiler.compile(request))) {
            var f = new JoltTestFrame(world, request);
            var sample = f.step();
            if (sample[f.debugStart] != 2 || sample[f.debugStart + 11] != 3 || sample[f.debugStart + 22] != -1)
                throw new AssertionError("Box, capsule, sphere debug types or order mismatch");
            for (int i = 0; i < fps; i++) sample = f.step(1f / fps, 0, 0, 0, true);
            return sample[f.debugStart + 22 + 5];
        }
    }
}
