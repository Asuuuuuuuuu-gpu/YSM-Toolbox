// Java encoding counterpart to YesSteveModel-Native modules/legacy/src/v3/codec
// (Apache-2.0). Implements the historical YSGP container, for compatibility only.
package vibeview.core.v3;

import com.elfmcys.ysm.buffer.BufferType;
import com.elfmcys.ysm.buffer.UniBuffer;
import com.elfmcys.ysm.natives.Zstd;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;

import static java.lang.Integer.rotateLeft;

public final class V3Envelope {
    private static final long FILE_SEED = 0x9E5599DB80C67C29L;
    private static final long MT_SEED = 0xD017CBBA7B5D3581L;
    private static final long PARAMETERS = 0xA62B1A2C43842BC3L;
    private static final SecureRandom RANDOM = new SecureRandom();

    private V3Envelope() {}

    public static void write(Path output, String summary, ByteBuffer payload) throws IOException {
        String text = summary.replace("\r\n", "\n").replace('\r', '\n').replace("\n", "\r\n");
        byte[] prefix = ("\uFEFFYSGP\r\n" + text).getBytes(StandardCharsets.UTF_8);
        if (summary.indexOf(0) >= 0 || prefix.length > 16 * 1024 * 1024) {
            throw new IOException("YSM v3 文件摘要过长或含有空字符");
        }
        byte[] salt = new byte[32], key = new byte[56];
        RANDOM.nextBytes(salt);
        RANDOM.nextBytes(key);
        ByteBuffer file;
        try (var storage = Zstd.compressAndHash(UniBuffer.borrow(payload), null, BufferType.ARRAY, 5)) {
            var frame = storage.nio();
            int size = prefix.length + 5 + 2 + salt.length + frame.remaining() + key.length + 8;
            if (size > 66 * 1024 * 1024) throw new IOException("压缩后的 YSM v3 文件超过 66 MiB。请切换导出格式或精简源资源，工具箱不会自动删除文件。");
            file = ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN);
            file.put(prefix).put((byte) 0).putInt(3);
            int start = file.position();
            file.putShort((short) salt.length).put(salt);
            int frameStart = file.position();
            file.put(frame);
            encodeHeaders(file, frameStart);
            mask(file.array(), start, file.position(), V3Hash.seeded(key, 0, key.length, MT_SEED));
            encodeChunks(file.array(), start, file.position(), key);
        }
        file.put(key);
        file.putLong(V3Hash.seeded(file.array(), 0, file.position(), FILE_SEED));
        Files.write(output, file.array());
    }

    // The frame header and block bodies are standard zstd. Only block headers differ.
    private static void encodeHeaders(ByteBuffer file, int pos) throws IOException {
        if (file.getInt(pos) != 0xFD2FB528) throw new IOException("无效的 Zstd 数据帧");
        int flags = file.get(pos + 4) & 255;
        boolean single = (flags & 32) != 0;
        int dictSize = new int[]{0, 1, 2, 4}[flags & 3];
        int sizeBytes = flags >>> 6 == 0 ? (single ? 1 : 0) : 1 << (flags >>> 6);
        pos += 5 + (single ? 0 : 1) + dictSize + sizeBytes;
        int end = file.position() - ((flags & 4) == 0 ? 0 : 4);
        while (pos + 3 <= end) {
            int header = Short.toUnsignedInt(file.getShort(pos)) | ((file.get(pos + 2) & 255) << 16);
            int length = header >>> 3, type = (header >>> 1) & 3, last = header & 1;
            if (type == 3) throw new IOException("无效的 Zstd 块类型");
            int tag = type == 2 ? 0 : type == 1 ? 1 : 3;
            file.put(pos, (byte) ((last << 7) | (tag << 5) | (length >>> 16)));
            file.putShort(pos + 1, (short) (length ^ 0xD4E9));
            pos += 3 + (type == 1 ? 1 : length);
            if (last != 0 && pos == end) return;
            if (last != 0) break;
        }
        throw new IOException("Zstd 数据帧不完整");
    }

    // Match std::mt19937_64 and its little-endian byte order.
    private static void mask(byte[] bytes, int start, int end, long seed) {
        long[] mt = new long[312];
        mt[0] = seed;
        for (int i = 1; i < mt.length; i++) {
            long x = mt[i - 1];
            mt[i] = 6364136223846793005L * (x ^ (x >>> 62)) + i;
        }
        for (int i = 0, pos = start; pos < end; i = (i + 1) % mt.length) {
            long x = (mt[i] & 0xffffffff80000000L) | (mt[(i + 1) % mt.length] & 0x7fffffffL);
            x = mt[(i + 156) % mt.length] ^ (x >>> 1) ^ ((x & 1) != 0 ? 0xB5026F5AA96619E9L : 0);
            mt[i] = x;
            x ^= (x >>> 29) & 0x5555555555555555L;
            x ^= (x << 17) & 0x71D67FFFEDA60000L;
            x ^= (x << 37) & 0xfff7eee000000000L;
            x ^= x >>> 43;
            for (int j = 0; j < 8 && pos < end; j++, x >>>= 8) bytes[pos++] ^= (byte) x;
        }
    }

    private static void quarter(int[] s, int a, int b, int c, int d) {
        s[a] += s[b]; s[d] = rotateLeft(s[d] ^ s[a], 16);
        s[c] += s[d]; s[b] = rotateLeft(s[b] ^ s[c], 12);
        s[a] += s[b]; s[d] = rotateLeft(s[d] ^ s[a], 8);
        s[c] += s[d]; s[b] = rotateLeft(s[b] ^ s[c], 7);
    }

    private static void rounds(int[] s, long parameters) {
        int count = 10 * (1 + (int) Long.remainderUnsigned(parameters, 3));
        for (int i = 0; i < count; i += 2) {
            quarter(s, 0, 4, 8, 12); quarter(s, 1, 5, 9, 13);
            quarter(s, 2, 6, 10, 14); quarter(s, 3, 7, 11, 15);
            quarter(s, 0, 5, 10, 15); quarter(s, 1, 6, 11, 12);
            quarter(s, 2, 7, 8, 13); quarter(s, 3, 4, 9, 14);
        }
    }

    private static void encodeChunks(byte[] bytes, int pos, int end, byte[] key) {
        long parameters = V3Hash.seeded(key, 0, key.length, PARAMETERS);
        var words = ByteBuffer.wrap(key).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer();
        int[] state = {0x61707865, 0x3320646e, 0x79622d32, 0x6b206574, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
        int[] block = state.clone();
        words.get(block, 4, 12);
        rounds(block, parameters);
        System.arraycopy(block, 0, state, 4, 4);
        System.arraycopy(block, 12, state, 8, 4);
        words.get(state, 14, 2);

        while (pos < end) {
            int length = 64 * (64 + (int) (parameters & 63));
            int limit = Math.min(end, pos + length);
            // Feedback uses the bytes before ChaCha, after the MT transform.
            long next = limit < end ? V3Hash.seeded(bytes, pos, length, PARAMETERS) : 0;
            while (pos < limit) {
                System.arraycopy(state, 0, block, 0, 16);
                rounds(block, parameters);
                for (int i = 0; i < 16 && pos < limit; i++) {
                    int x = block[i] + state[i];
                    for (int j = 0; j < 4 && pos < limit; j++, x >>>= 8) bytes[pos++] ^= (byte) x;
                }
                if (++state[12] == 0) state[13]++;
            }
            parameters = next;
            for (int i = 4; i < 16; i++) state[i] ^= (int) (next >>> (32 * (i & 1)));
        }
    }
}
