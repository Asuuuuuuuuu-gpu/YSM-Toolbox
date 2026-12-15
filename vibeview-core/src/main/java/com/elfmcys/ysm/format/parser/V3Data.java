package com.elfmcys.ysm.format.parser;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

/** Binary primitives shared by the version 32 model records. */
final class V3Data {
    private static final int LIMIT = 256 * 1024 * 1024;
    private ByteBuffer data = ByteBuffer.allocate(65536).order(ByteOrder.LITTLE_ENDIAN);

    private void reserve(int count) throws IOException {
        if (count <= data.remaining()) return;
        if (count > LIMIT - data.position()) throw new IOException("YSM v3 模型数据超过 256 MiB");
        int size = Math.max(data.position() + count, data.capacity() * 2);
        data = ByteBuffer.allocate(Math.min(size, LIMIT)).order(ByteOrder.LITTLE_ENDIAN).put(data.flip());
    }

    ByteBuffer payload() { return data.duplicate().flip(); }

    void fixed(int value) throws IOException { reserve(4); data.putInt(value); }

    void number(double value) throws IOException { fixed(Float.floatToRawIntBits((float) value)); }

    void count(long n) throws IOException {
        if (n < 0) throw new IOException("YSM v3 不支持负长度");
        do {
            reserve(1);
            data.put((byte) ((n & 127) | (n > 127 ? 128 : 0)));
            n >>>= 7;
        } while (n != 0);
    }

    boolean flag(boolean present) throws IOException {
        count(present ? 1 : 0);
        return present;
    }

    void bytes(ByteBuffer value) throws IOException {
        count(value.remaining());
        reserve(value.remaining());
        data.put(value);
    }

    void string(String value) throws IOException {
        if (value == null || value.isEmpty()) count(0);
        else bytes(ByteBuffer.wrap(value.getBytes(StandardCharsets.UTF_8)));
    }

    void strings(List<String> values) throws IOException {
        count(values.size());
        for (var value : values) string(value);
    }

    void map(Map<String, String> values) throws IOException {
        count(values.size());
        for (var entry : values.entrySet()) {
            string(entry.getKey());
            string(entry.getValue());
        }
    }
}
