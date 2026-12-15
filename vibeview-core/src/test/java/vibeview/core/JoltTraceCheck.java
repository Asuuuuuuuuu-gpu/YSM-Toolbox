package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Locale;

/** Replay an identical continuous root path at three render rates without resampling Jolt. */
final class JoltTraceCheck {
    private static final int SAMPLE_HZ = 30;
    private static final int COMPARE_SECONDS = 6, SECONDS = 15;
    private static final double START = 1.5, END = 2.5, REST_FROM = 70d / 60;
    private static final double SETTLE_DEGREES = 1, STRICT_DEGREES = .25;
    private static final float[] IDENTITY = {0, 0, 0, 0, 0, 0, 1};

    private record Trace(int fps, String[] bones, float[][] common, byte[] digest) {}

    static void check(PhysicsCompiler.Request request, Path zip, Path csv) throws Exception {
        var asset = PhysicsCompiler.compile(request);
        String hash;
        try (var in = Files.newInputStream(zip)) {
            var digest = MessageDigest.getInstance("SHA-256");
            var buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) >= 0;) digest.update(buffer, 0, n);
            hash = HexFormat.of().formatHex(digest.digest());
        }
        System.out.println("Jolt fixture SHA-256: " + hash);
        try (var out = csv == null ? null : Files.newBufferedWriter(csv, StandardOpenOption.CREATE_NEW)) {
            if (out != null) out.write("fps,tick,seconds,rootX,rootY,rootZ,slot,bone,tx,ty,tz,qx,qy,qz,qw,angleDeg\n");
            Trace low = sample(request, asset, 30, false, out);
            Trace reference = sample(request, asset, 60, false, out);
            Trace high = sample(request, asset, 120, false, out);
            Trace replay = sample(request, asset, 60, true, null);
            if (!Arrays.equals(reference.digest, replay.digest))
                throw new AssertionError("Debug snapshot changed the solver, or replay diverged");
            System.out.println("60 fps replay, debug on vs off: identical for all " + (SECONDS * 60 + 1) + " frames");
            compare(low, reference);
            compare(high, reference);
        }
    }

    private static Trace sample(PhysicsCompiler.Request request, PhysicsCompiler.Asset asset, int fps, boolean debug,
                                BufferedWriter out) throws Exception {
        try (var world = new JoltWorld("trace", asset)) {
            var f = new JoltTestFrame(world, request);
            var slots = world.info.dynamic();
            if (slots.length == 0) throw new AssertionError("Need at least one dynamic bone to benchmark drag");
            var bones = new String[slots.length];
            for (int i = 0; i < slots.length; i++) bones[i] = world.info.names().get(slots[i]);
            var common = new float[SAMPLE_HZ * COMPARE_SECONDS + 1][];
            var recent = new float[fps / 10][];
            var digest = MessageDigest.getInstance("SHA-256");
            var packed = ByteBuffer.allocate(f.debugStart * 4).order(ByteOrder.LITTLE_ENDIAN);
            double rest = 0, peak = 0, tail = 0, peakTime = 0, finalDrift = 0;
            int peakBone = 0, lastUnsettled = (int) (fps * END) - 1;
            int lastStrict = lastUnsettled;
            float[] reference = null;
            for (int tick = 0; tick <= fps * SECONDS; tick++) {
                double time = tick / (double) fps;
                float x = time < START || time >= END ? 0 : (float) (.18 * Math.sin(6 * Math.PI * (time - START)));
                var result = f.step(tick == 0 ? 0 : 1f / fps, x, 0, 0, debug);
                packed.asFloatBuffer().put(result, 0, f.debugStart);
                digest.update(packed.array());
                if (tick == 0) f.expectReset(result);
                if (time <= COMPARE_SECONDS && tick % (fps / SAMPLE_HZ) == 0)
                    common[tick / (fps / SAMPLE_HZ)] = Arrays.copyOf(result, f.debugStart);
                if (time == START) reference = result;
                for (int i = 0; i < slots.length; i++) {
                    int offset = 7 * i;
                    double angle = angle(result, offset, IDENTITY, 0);
                    if (time >= REST_FROM && time < START) rest = Math.max(rest, angle);
                    if (time >= START && time < END && angle > peak) {
                        peak = angle;
                        peakBone = i;
                        peakTime = time;
                    }
                    if (time >= 4.5 && time < 5) tail = Math.max(tail, angle);
                    if (time >= END) {
                        double movement = angle(result, offset, recent[tick % recent.length], offset);
                        if (movement > SETTLE_DEGREES) lastUnsettled = tick;
                        if (movement > STRICT_DEGREES) lastStrict = tick;
                        if (time == SECONDS) finalDrift = Math.max(finalDrift, angle(result, offset, reference, offset));
                    }
                    if (out != null) write(out, fps, tick, time, x, slots[i], bones[i], result, offset, angle);
                }
                recent[tick % recent.length] = result;
            }
            if (!(peak > rest + 2 && tail < peak - 2)) throw new AssertionError("No drag recovery at " + fps + " fps");
            if (!debug) {
                System.out.printf(Locale.ROOT,
                    "%3d fps: rest %.3f, peak %.3f (%s at %.4f s), tail %.3f deg, settle %s, strict %s, final drift %.4f deg%n",
                    fps, rest, peak, bones[peakBone], peakTime, tail, settled(lastUnsettled, fps), settled(lastStrict, fps), finalDrift);
            }
            return new Trace(fps, bones, common, digest.digest());
        }
    }

    private static String settled(int last, int fps) {
        double recovery = (last + 1) / (double) fps - END;
        return recovery > SECONDS - END - .5 ? "not settled" : String.format(Locale.ROOT, "%.4f s", recovery);
    }

    private static void write(BufferedWriter out, int fps, int tick, double time, float x, int slot, String bone,
                              float[] result, int offset, double angle) throws IOException {
        String label = bone.replace("\"", "\"\"");
        if (!label.isEmpty() && "=+-@\t\r\n".indexOf(label.charAt(0)) >= 0) label = "'" + label;
        out.write(fps + "," + tick + "," + time + "," + x + ",0,0," + slot + ",\"" + label + "\"");
        for (int i = 0; i < 7; i++) out.write("," + result[offset + i]);
        out.write("," + angle + "\n");
    }

    // Magnitude of relative rotation. q and -q represent the same pose.
    private static double angle(float[] a, int ai, float[] b, int bi) {
        double dot = 0, aa = 0, bb = 0;
        for (int i = 3; i < 7; i++) {
            double x = a[ai + i], y = b[bi + i];
            dot += x * y;
            aa += x * x;
            bb += y * y;
        }
        if (Math.abs(dot) == aa && aa == bb) return 0;
        return Math.toDegrees(2 * Math.acos(Math.min(1, Math.abs(dot) / Math.sqrt(aa * bb))));
    }

    private static void compare(Trace trace, Trace reference) {
        if (!Arrays.equals(trace.bones, reference.bones)) throw new AssertionError("Dynamic slot mapping changed");
        double worst = 0, square = 0, maxDelta = 0;
        int n = 0, index = 0, bone = 0;
        for (int t = 0; t < trace.common.length; t++) {
            var a = trace.common[t];
            var b = reference.common[t];
            for (int p = 0; p < a.length; p += 7) {
                double distance2 = 0;
                for (int k = p; k < p + 3; k++) distance2 += Math.pow(a[k] - b[k], 2);
                maxDelta = Math.max(maxDelta, Math.sqrt(distance2));
                double diff = angle(a, p, b, p);
                if (diff > worst) {
                    worst = diff;
                    index = t;
                    bone = p / 7;
                }
                square += diff * diff;
                n++;
            }
        }
        System.out.printf(Locale.ROOT, "%d vs %d fps: %d samples, RMS %.4f, max %.4f deg (%s at %.4f s), translation %.7f m%n",
            trace.fps, reference.fps, n, Math.sqrt(square / n), worst, trace.bones[bone], index / (double) SAMPLE_HZ, maxDelta);
    }
}
