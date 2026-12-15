package com.elfmcys.ysm.natives.legacy;

import com.elfmcys.quickbuf.ProtoSource;
import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import java.io.IOException;
import java.nio.ByteBuffer;

/** The snap2 native V3 projector reflects State.sound_effects as field 7.
 * The Java schema reserves the gap and reads field 8. Only adapt that exact
 * nested message in a private copy. Never change the borrowed native data. */
final class LegacyControllerData {
    // ModelData.animation_controllers -> map.value -> controllers -> states
    private static final int[] PATH = {3, 2, 1, 3};
    private final ByteBuffer original;
    private final ProtoSource input;
    private byte[] copy;

    private LegacyControllerData(ByteBuffer bytes) {
        original = bytes.slice();
        input = ProtoSource.newInstance(original.duplicate());
    }

    static ModelDataProto read(ByteBuffer bytes) throws IOException {
        var reader = new LegacyControllerData(bytes);
        reader.scan(0);
        return ModelDataProto.parseFrom(reader.copy == null
            ? ProtoSource.newInstance(reader.original) : ProtoSource.newInstance(reader.copy));
    }

    private void scan(int depth) throws IOException {
        boolean state = depth == PATH.length;
        int tagOfInterest = ((state ? 7 : PATH[depth]) << 3) | 2;
        int firstLegacy = -1;
        boolean modern = false;
        for (int tag; (tag = input.readTag()) != 0;) {
            if (tag == tagOfInterest && !state) {
                int limit = input.pushLimit(input.readRawVarint32());
                try {
                    scan(depth + 1);
                } finally {
                    input.popLimit(limit);
                }
                continue;
            }
            if (state && tag == tagOfInterest && firstLegacy < 0) firstLegacy = input.getTotalBytesRead() - 1;
            if (state && tag == (8 << 3 | 2)) modern = true;
            if (!input.skipField(tag)) throw new IOException("无效的 V3 控制器字段");
        }
        // Prefer the actual Java field if a future projector emits both.
        if (firstLegacy < 0 || modern) return;
        if (copy == null) {
            copy = new byte[original.remaining()];
            original.duplicate().get(copy);
        }
        int end = input.getTotalBytesRead();
        input.rewindTo(firstLegacy);
        while (input.getTotalBytesRead() < end) {
            int tag = input.readTag();
            if (tag == tagOfInterest) copy[input.getTotalBytesRead() - 1] = (8 << 3 | 2);
            if (!input.skipField(tag)) throw new IOException("无效的 V3 控制器音效字段");
        }
    }
}
