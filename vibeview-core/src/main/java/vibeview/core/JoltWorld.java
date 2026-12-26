package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.List;

/** One world per active player. Calls are serialized by PhysicsService. */
final class JoltWorld implements AutoCloseable {
    // Match PlayerPhysicsSession. The viewer also sends
    // zero explicitly to reset after a seek, never to advance a paused pose.
    private static final float RESET_SECONDS = 5f / 20;
    private static final double JUMP_SQUARED = 16 * 16;
    static final class InvalidFrame extends IOException {
        InvalidFrame(String message) { super(message); }
    }
    private static native long create(byte[] spec, int[] dynamicSlots) throws IOException;
    private static native int run(long handle, float[] frame, float[] result, boolean debug) throws IOException;
    private static native void destroy(long handle);

    record Source(boolean initial, String quantity, Object value) {}
    record Info(String id, List<String> names, int[] dynamic, int bodies, int joints, int distances,
                List<Integer> unanchored, List<Source> sources) {}
    final Info info;
    final float[] frame;
    private final PhysicsCompiler.Parameters parameters;
    private final float[] packet;
    private final int attributesEnd;
    private final float[] output, debugOutput;
    private long handle;
    private boolean reset = true;
    private float x, y, z;
    long lastUse = System.nanoTime();

    JoltWorld(String id, PhysicsCompiler.Asset asset) throws IOException {
        var dynamic = new int[asset.dynamic()];
        var sources = new java.util.ArrayList<Source>();
        try {
            for (var source : asset.sources())
                sources.add(new Source(source.initial(), source.quantity(), PreviewExpression.read(source.program())));
        } catch (Exception ex) {
            throw new IOException("物理表达式无法读取", ex);
        }
        info = new Info(id, asset.names(), dynamic, asset.bodies(), asset.joints(), asset.distances(), asset.unanchored(), sources);
        attributesEnd = 5 + 14 * info.names.size();
        parameters = asset.parameters();
        frame = new float[attributesEnd + parameters.inputs()];
        packet = sources.isEmpty() ? frame : new float[attributesEnd + parameters.slots()];
        output = new float[7 * dynamic.length];
        debugOutput = new float[output.length + 11 * info.bodies];
        handle = create(asset.spec(), dynamic);
        if (handle == 0) throw new IOException("物理世界创建失败");
    }

    byte[] step(byte[] bytes) throws IOException {
        if (handle == 0) throw new IOException("物理世界已关闭");
        if (bytes.length != frame.length * 4) throw new IOException("物理输入帧大小错误");
        lastUse = System.nanoTime();
        boolean first = reset;
        // A rejected sample invalidates the preceding result. Commit history
        // only once both the input and the solver response are valid.
        reset = true;
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(frame);
        for (int i = 0; i < frame.length; i++) {
            if (!Float.isFinite(frame[i])) {
                String source = i < 5 ? "" : i < attributesEnd ? " · " + info.names.get((i - 5) / 14)
                    : " · " + info.sources.get(i - attributesEnd).quantity();
                throw new InvalidFrame("物理输入包含非有限数值" + source);
            }
        }
        if (frame[0] < 0) throw new InvalidFrame("物理步长不能为负");
        double dx = (double) frame[1] - x, dy = (double) frame[2] - y, dz = (double) frame[3] - z;
        if (first || frame[0] >= RESET_SECONDS || dx * dx + dy * dy + dz * dz >= JUMP_SQUARED)
            frame[0] = 0;
        boolean debug = frame[4] != 0;
        var result = debug ? debugOutput : output;
        if (packet != frame) {
            System.arraycopy(frame, 0, packet, 0, attributesEnd);
            if (!parameters.expand(frame, attributesEnd, packet, attributesEnd))
                throw new InvalidFrame("物理参数超出有效范围");
        }
        int error = run(handle, packet, result, debug);
        if (error != 0) {
            int bone = (error & 0xfffff) - 1;
            String text = switch (error >>> 20) {
                case 5 -> "不支持负缩放";
                case 6 -> "缩放超出物理范围";
                case 7 -> "此骨骼需要等比缩放";
                case 10 -> "物理初始参数超出有效范围";
                default -> "物理输入无效";
            };
            throw new InvalidFrame(text + (bone >= 0 && bone < info.names.size() ? " · " + info.names.get(bone) : ""));
        }
        for (float f : result) if (!Float.isFinite(f)) throw new IOException("物理求解产生非有限数值");
        x = frame[1];
        y = frame[2];
        z = frame[3];
        reset = false;
        var buffer = ByteBuffer.allocate(result.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        buffer.asFloatBuffer().put(result);
        return buffer.array();
    }

    @Override public void close() {
        if (handle != 0) destroy(handle);
        handle = 0;
    }
}
