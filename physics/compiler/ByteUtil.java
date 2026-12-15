package com.elfmcys.quickbuf;

// Only the byte[] operations reached by the physics schema. Quickbuf's JVM
// implementation also probes Unsafe, which does not exist in a browser.
final class ByteUtil {
    static void writeLittleEndian32(byte[] b, int i, int n) {
        b[i] = (byte) n;
        b[i+1] = (byte) (n >>> 8);
        b[i+2] = (byte) (n >>> 16);
        b[i+3] = (byte) (n >>> 24);
    }
    static int readLittleEndian32(byte[] b, int i) {
        return (b[i]&255) | ((b[i+1]&255) << 8) | ((b[i+2]&255) << 16) | (b[i+3] << 24);
    }
    static void writeFloat(byte[] b, int i, float value) {
        writeLittleEndian32(b, i, Float.floatToRawIntBits(value));
    }
    static float readFloat(byte[] b, int i) {
        return Float.intBitsToFloat(readLittleEndian32(b, i));
    }
    static void readBytes(byte[] b, int i, byte[] out, int offset, int length) {
        System.arraycopy(b, i, out, offset, length);
    }
}
