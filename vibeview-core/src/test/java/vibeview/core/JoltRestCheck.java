package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.google.gson.JsonParser;
import java.nio.file.Path;
import java.util.Locale;

/**
 * Optional diagnostic for checkJolt fixtures. Replay the exact production
 * request first, then isolate contact terms in throw-away in-memory copies.
 * The strict threshold, timestep, compiler and solver are identical for every
 * run. No animation, Molang or rendering thread participates in the test.
 */
final class JoltRestCheck {
    private static final double STRICT = .25;
    private static final double ORDINARY = 1;

    public static void main(String[] args) throws Exception {
        System.load(Path.of(args[0]).toRealPath().toString());
        var original = JoltWorldCheck.sample(args[1]);
        System.out.println("fps,variant,settle1s,settle025s,lastSecondMaxDeg,lastSecondSampleCountOver025,lastSecondWorstBone");
        for (int fps : new int[]{30, 60, 120}) {
            run(original, fps, "original");
            run(original, fps, "stationary");
            for (String variant : new String[]{"noInterChain", "noBody", "noContacts", "noGravity"}) {
                var copy = JsonParser.parseString(original.json()).getAsJsonObject();
                for (var element : copy.getAsJsonArray("chains")) {
                    var chain = element.getAsJsonObject();
                    if (variant.equals("noContacts") || variant.equals("noInterChain"))
                        chain.addProperty("inter_chain_collision", false);
                    if (variant.equals("noContacts") || variant.equals("noBody"))
                        chain.addProperty("collide_with_body", false);
                    if (variant.equals("noContacts")) chain.addProperty("self_collision", false);
                    if (variant.equals("noGravity")) chain.addProperty("gravity", 0);
                }
                run(new PhysicsCompiler.Request(original.bones(), copy.toString(), null), fps, variant);
            }
        }
    }

    private static void run(PhysicsCompiler.Request input, int fps, String variant) throws Exception {
        var asset = PhysicsCompiler.compile(input);
        try (var world = new JoltWorld("rest", asset)) {
            var frame = new JoltTestFrame(world, input);
            int[] slots = world.info.dynamic();
            var history = new float[fps / 10][];
            int lastStrict = fps * 5 / 2 - 1, lastOrdinary = lastStrict, count = 0;
            double worst = 0;
            String name = "";
            for (int tick = 0; tick <= fps * 15; tick++) {
                double time = tick / (double) fps;
                float x = time < 1.5 || time >= 2.5 || variant.equals("stationary")
                    ? 0 : (float) (.18 * Math.sin(6 * Math.PI * (time - 1.5)));
                var current = frame.step(tick == 0 ? 0 : 1f / fps, x, 0, 0, false);
                int index = tick % history.length;
                if (time >= 2.5) for (int k = 0; k < slots.length; k++) {
                    double delta = angle(history[index], current, k * 7 + 3);
                    if (delta > ORDINARY) lastOrdinary = tick;
                    if (delta > STRICT) lastStrict = tick;
                    if (time <= 14) continue;
                    if (delta > STRICT) count++;
                    if (delta > worst) {
                        worst = delta;
                        name = asset.names().get(slots[k]);
                    }
                }
                history[index] = current;
            }
            System.out.printf(Locale.ROOT, "%d,%s,%s,%s,%.6f,%d,\"%s\"%n",
                fps, variant, settle(lastOrdinary, fps), settle(lastStrict, fps), worst, count, name.replace("\"", "\"\""));
        }
    }

    private static String settle(int last, int fps) {
        double afterRelease = (last + 1) / (double) fps - 2.5;
        return afterRelease > 12 ? "unsettled" : String.format(Locale.ROOT, "%.4f", afterRelease);
    }

    private static double angle(float[] a, float[] b, int offset) {
        double dot = 0, aa = 0, bb = 0;
        for (int i = offset; i < offset + 4; i++) {
            double x = a[i], y = b[i];
            dot += x * y;
            aa += x * x;
            bb += y * y;
        }
        return Math.toDegrees(2 * Math.acos(Math.min(1, Math.abs(dot) / Math.sqrt(aa * bb))));
    }
}
