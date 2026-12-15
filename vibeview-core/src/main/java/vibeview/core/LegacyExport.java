package vibeview.core;

import com.elfmcys.ysm.format.legacy.LegacyContainerHeader;
import com.elfmcys.ysm.natives.NativeArchive;

import javax.crypto.Cipher;
import javax.crypto.CipherOutputStream;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.BufferedOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.Channels;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.DigestInputStream;
import java.security.DigestOutputStream;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Random;
import java.util.zip.DeflaterOutputStream;

final class LegacyExport {
    private static final int MAGIC = 0x59534750;
    private static final int HEADER_SIZE = 24;
    private static final SecureRandom RANDOM = new SecureRandom();

    private LegacyExport() {}

    static void write(Path directory, Path output, int version) throws IOException {
        if (version != 1 && version != 2) throw new IOException("不支持写入 YSM v" + version);
        var members = new LinkedHashMap<String, byte[]>();
        var archive = FileChannel.open(output, StandardOpenOption.CREATE_NEW,
            StandardOpenOption.READ, StandardOpenOption.WRITE);
        boolean verified = false;
        try {
            try (archive; var paths = Files.walk(directory)) {
                archive.position(HEADER_SIZE);
                for (var path : paths.sorted().toList()) {
                    if (Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) continue;
                    if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) || Files.isSameFile(path, output)) {
                        throw new IOException("无法打包该目录项 " + directory.relativize(path));
                    }
                    var name = directory.relativize(path).toString().replace('\\', '/');
                    members.put(name, writeMember(archive, name, path, version));
                }
                archive.position(HEADER_SIZE);
                var digest = MessageDigest.getInstance("MD5");
                new DigestInputStream(Channels.newInputStream(archive), digest).transferTo(OutputStream.nullOutputStream());
                archive.position(0);
                var header = new DataOutputStream(Channels.newOutputStream(archive));
                header.writeInt(MAGIC);
                header.writeInt(version);
                header.write(digest.digest());
            }
            verify(output, members, version);
            verified = true;
        } catch (GeneralSecurityException failure) {
            throw new IOException("无法写入 YSM v" + version + " 资源包", failure);
        } finally {
            if (!verified) Files.deleteIfExists(output);
        }
    }

    private static byte[] writeMember(FileChannel archive, String name, Path file, int version)
        throws IOException, GeneralSecurityException {
        var encodedName = name.getBytes(StandardCharsets.UTF_8);
        if (version == 2) encodedName = Base64.getEncoder().encode(encodedName);
        var output = new DataOutputStream(Channels.newOutputStream(archive));
        output.writeInt(encodedName.length);
        output.write(encodedName);
        long header = archive.position();
        int keyFieldSize = version == 2 ? Integer.BYTES + 32 : 16;
        long body = header + Integer.BYTES + keyFieldSize + 16;
        archive.position(body);

        var key = new byte[16];
        var iv = new byte[16];
        RANDOM.nextBytes(key);
        RANDOM.nextBytes(iv);
        var checksum = MessageDigest.getInstance("SHA-256");
        var digest = MessageDigest.getInstance("MD5");
        var member = new DigestOutputStream(new BufferedOutputStream(output), digest) {
            @Override public void close() throws IOException { flush(); }
        };
        try (var stream = new DigestInputStream(Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS), checksum);
             var packed = new DeflaterOutputStream(new CipherOutputStream(member, encryptor(key, iv)))) {
            stream.transferTo(packed);
        }
        long end = archive.position();
        archive.position(header);
        output.writeInt(Math.toIntExact(end - body));
        if (version == 2) {
            var wrappingKey = new byte[16];
            new Random(ByteBuffer.wrap(digest.digest()).getLong(8)).nextBytes(wrappingKey);
            var wrapped = encryptor(wrappingKey, iv).doFinal(key);
            output.writeInt(wrapped.length);
            output.write(wrapped);
        } else {
            output.write(key);
        }
        output.write(iv);
        archive.position(end);
        return checksum.digest();
    }

    private static Cipher encryptor(byte[] key, byte[] iv) throws GeneralSecurityException {
        var cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        return cipher;
    }

    private static void verify(Path output, Map<String, byte[]> members, int version) throws IOException, GeneralSecurityException {
        var expected = version == 1 ? LegacyContainerHeader.Version.V1_RAW : LegacyContainerHeader.Version.V2_RAW;
        if (LegacyContainerHeader.probe(output) != expected) throw new IOException("YSM 文件头校验失败");
        var checksum = MessageDigest.getInstance("SHA-256");
        try (var archive = NativeArchive.open(output.toAbsolutePath().toString())) {
            if (archive.members().size() != members.size()) throw new IOException("YSM 资源数量不匹配");
            for (var entry : members.entrySet()) {
                var restored = archive.getFile(entry.getKey());
                if (restored == null) throw new IOException("YSM 缺少资源 " + entry.getKey());
                checksum.update(restored.nio());
                if (!MessageDigest.isEqual(checksum.digest(), entry.getValue()))
                    throw new IOException("YSM 回读内容不匹配 " + entry.getKey());
            }
        }
    }
}
