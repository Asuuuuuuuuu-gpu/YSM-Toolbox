package com.elfmcys.ysm.format.parser;

import java.io.ByteArrayOutputStream;
import java.io.IOException;

/** Emit the new ModelData field independently of the snap2 writer. */
public final class PhysicsTestPayload {
    public static byte[] model(PhysicsCompiler.Request input) throws IOException {
        var bytes = PhysicsCompiler.encode(input);
        var out = new ByteArrayOutputStream();
        out.write(10); // empty geo_models map entry to exercise skipping
        out.write(0);
        out.write(34);
        int size = bytes.length;
        while (size >= 128) {
            out.write(128 | (size & 127));
            size >>>= 7;
        }
        out.write(size);
        out.writeBytes(bytes);
        return out.toByteArray();
    }
}
