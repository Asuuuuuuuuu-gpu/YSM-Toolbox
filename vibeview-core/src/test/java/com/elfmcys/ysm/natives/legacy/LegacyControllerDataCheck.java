package com.elfmcys.ysm.natives.legacy;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/** Cover both projector layouts independently of which DLL is installed. */
public final class LegacyControllerDataCheck {
    private static byte[] text(int field, String text) {
        return message(field, text.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] message(int field, byte[]... fields) {
        var out = new ByteArrayOutputStream();
        out.write(field << 3 | 2);
        int size = Arrays.stream(fields).mapToInt(bytes -> bytes.length).sum();
        while (size >= 128) {
            out.write(128 | size & 127);
            size >>>= 7;
        }
        out.write(size);
        for (var bytes : fields) out.writeBytes(bytes);
        return out.toByteArray();
    }

    public static void check() throws Exception {
        var controller = message(1, text(1, "player.main"),
            message(3, text(1, "old"), text(7, "nested/旧音效"), text(7, "second")),
            message(3, text(1, "new"), text(8, "new")),
            message(3, text(1, "both"), text(7, "skip"), text(8, "actual")),
            message(3, text(1, "reverse"), text(8, "preferred"), text(7, "skip")),
            message(3, text(1, "empty"), new byte[]{7 << 3, 1}));
        var bytes = message(3, text(1, "file"), message(2, controller));
        var buffer = ByteBuffer.allocateDirect(bytes.length + 6);
        buffer.position(3).put(bytes).flip().position(3);
        var model = LegacyControllerData.read(buffer.asReadOnlyBuffer());
        var states = model.animationControllers().get("file").controllers().get(0).states();
        var sounds = states.stream().map(s -> List.copyOf(s.soundEffects())).toList();
        if (!sounds.equals(List.of(List.of("nested/旧音效","second"),List.of("new"),List.of("actual"),
                List.of("preferred"),List.of()))) throw new AssertionError("Legacy state projection " + sounds);
        if (buffer.position() != 3 || !buffer.equals(ByteBuffer.wrap(bytes)))
            throw new AssertionError("Modified borrowed V3 payload");
    }
}
