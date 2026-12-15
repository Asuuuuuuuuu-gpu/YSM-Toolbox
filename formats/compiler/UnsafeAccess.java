package com.elfmcys.quickbuf;

// A Web Worker has no native heap. Select Quickbuf's checked byte[] path.
final class UnsafeAccess {
    static final boolean IS_LITTLE_ENDIAN = true;
    static boolean allowUnalignedAccess() { return false; }
    static boolean isAvailable() { return false; }
    static boolean isCopyMemoryAvailable() { return false; }
}
