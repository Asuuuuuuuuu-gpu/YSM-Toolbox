package vibeview.core;

import com.elfmcys.ysm.format.legacy.LegacyContainerHeader;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

enum ModelFormat {
    MXC("MXC"), YSM_V1("YSM v1"), YSM_V2("YSM v2"), YSM_V3("YSM v3");

    private static final byte[] MXC_SIGNATURE = {(byte)0xef, (byte)0xbb, (byte)0xbf, 'Y','S','G','P','2',10,10};
    final String label;

    ModelFormat(String label) { this.label = label; }

    static ModelFormat detect(Path file) throws IOException {
        try (var input = Files.newInputStream(file)) {
            if (Arrays.equals(input.readNBytes(MXC_SIGNATURE.length), MXC_SIGNATURE)) return MXC;
        }
        return switch (LegacyContainerHeader.probe(file)) {
            case V1_RAW -> YSM_V1;
            case V2_RAW -> YSM_V2;
            case V3_ENCRYPTED -> YSM_V3;
            case UNSUPPORTED -> throw new IOException("无法识别文件头，请选择 YSM v1、v2、v3 或 MXC 模型");
        };
    }
}
