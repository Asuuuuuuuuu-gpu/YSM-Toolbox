package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.HashMap;

/** Exercise exactly the binary frame consumed by /api/physics/step. */
final class JoltTestFrame {
    final JoltWorld world;
    final byte[] bytes;
    final FloatBuffer data;
    final int debugStart;

    JoltTestFrame(JoltWorld world, PhysicsCompiler.Request request) {
        this.world = world;
        bytes = new byte[world.frame.length * Float.BYTES];
        data = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        debugStart = world.info.dynamic().length * 7;
        var byName = new HashMap<String, PhysicsCompiler.Bone>();
        for (var bone : request.bones()) byName.put(bone.name(), bone);
        for (int i = 0; i < world.info.names().size(); i++) {
            var bone = byName.get(world.info.names().get(i));
            for (int k = 0; k < 3; k++) {
                data.put(5 + i * 14 + k, bone.rotation()[k]);
                data.put(5 + i * 14 + 6 + k, 1);
            }
        }
    }

    int attribute(String name, int offset) {
        int index = world.info.names().indexOf(name);
        if (index < 0) throw new AssertionError("Missing fixture bone " + name);
        return 5 + index * 14 + offset;
    }

    float[] step(float dt, float x, float y, float z, boolean debug) throws IOException {
        data.put(0, dt).put(1, x).put(2, y).put(3, z).put(4, debug ? 1 : 0);
        var output = world.step(bytes);
        var result = new float[debugStart + (debug ? 11 * world.info.bodies() : 0)];
        if (output.length != result.length * Float.BYTES) throw new AssertionError("Frame length mismatch");
        ByteBuffer.wrap(output).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(result);
        for (float v : result) if (!Float.isFinite(v)) throw new AssertionError("Nonfinite solver output");
        for (int i = 3; i < debugStart; i += 7) {
            float norm = 0;
            for (int k = i; k < i + 4; k++) norm += result[k] * result[k];
            if (Math.abs(norm - 1) > 1e-4) throw new AssertionError("Non-unit orientation " + norm);
        }
        return result;
    }

    float[] step() throws IOException {
        return step(1f / 60, 0, 0, 0, true);
    }

    void expectReset(float[] received) {
        for (int i = 0; i < debugStart; i++) {
            if (received[i] != (i % 7 == 6 ? 1 : 0))
                throw new AssertionError("Expected identity delta at " + i + ", got " + received[i]);
        }
    }
}
