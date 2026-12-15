// Copyright (c) 2011 Google, Inc.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// Java port of the YSM legacy v3 fork in YesSteveModel-Native
// modules/legacy/src/v3/codec/modified_city_hash.cc (Apache-2.0).
package vibeview.core.v3;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

import static java.lang.Long.reverseBytes;
import static java.lang.Long.rotateRight;

/** Only the 56-byte key, complete stream chunks and the file footer use this hash. */
final class V3Hash {
    private static final long K1 = 0x91AF10802CAB25A5L;
    private static final long K2 = 0xAF29CE778879D9C7L;
    private static final long MUL = 0xDE0F6EE09BDBAB91L;

    private static long mix(long x) { return x ^ (x >>> 47); }

    private static long pair(long high, long low) {
        // The historical fork reverses the usual CityHash uint128 ordering.
        long a = mix((low ^ high) * MUL);
        return mix((high ^ a) * MUL) * MUL;
    }

    static long seeded(byte[] bytes, int offset, int length, long seed) {
        if (length < 33) throw new IllegalArgumentException("Invalid v3 hash input");
        var data = ByteBuffer.wrap(bytes, offset, length).slice().order(ByteOrder.LITTLE_ENDIAN);
        return pair((length <= 64 ? shortHash(data) : longHash(data)) - K2, seed);
    }

    private static long shortHash(ByteBuffer data) {
        int n = data.limit();
        long mul = K2 + n * 2L;
        long a = data.getLong(0) * K2, b = data.getLong(8);
        long c = data.getLong(n - 24), d = data.getLong(n - 32);
        long e = data.getLong(16) * K2, f = data.getLong(24) * 9;
        long g = data.getLong(n - 8), h = data.getLong(n - 16) * mul;
        long u = rotateRight(a + g, 43) + (rotateRight(b, 30) + c) * 9;
        long v = ((a + g) ^ d) + f + 1;
        long w = reverseBytes((u + v) * mul) + h;
        long x = rotateRight(e + f, 42) + c;
        long y = (reverseBytes((v + w) * mul) + g) * mul;
        long z = e + f + c;
        a = reverseBytes((x + z) * mul + y) + b;
        return mix((z + a) * mul + d + h) * mul + x;
    }

    private static final class Pair {
        long first, second;

        void update(ByteBuffer data, int i, long a, long b) {
            long z = data.getLong(i + 24);
            a += data.getLong(i);
            b = rotateRight(b + a + z, 21);
            long c = a;
            a += data.getLong(i + 8) + data.getLong(i + 16);
            first = a + z;
            second = b + rotateRight(a, 44) + c;
        }
    }

    private static long longHash(ByteBuffer data) {
        int tail = data.limit() - 64;
        long x = data.getLong(tail + 24);
        long y = data.getLong(tail + 48) + data.getLong(tail + 8);
        long z = pair(data.getLong(tail + 16) + data.limit(), data.getLong(tail + 40));
        var v = new Pair();
        var w = new Pair();
        v.update(data, tail, data.limit(), z);
        w.update(data, tail + 32, y + K1, x);
        x = x * K1 + data.getLong(0);
        for (int i = 0; i < tail; i += 64) {
            x = rotateRight(x + y + v.first + data.getLong(i + 8), 37) * K1;
            y = rotateRight(y + v.second + data.getLong(i + 48), 42) * K1;
            x ^= w.second;
            y += v.first + data.getLong(i + 40);
            z = rotateRight(z + w.first, 33) * K1;
            v.update(data, i, v.second * K1, x + w.first);
            w.update(data, i + 32, z + w.second, y + data.getLong(i + 16));
            long tmp = x;
            x = z;
            z = tmp;
        }
        return pair(pair(v.first, w.first) + mix(y) * K1 + z, pair(v.second, w.second) + x);
    }
}
