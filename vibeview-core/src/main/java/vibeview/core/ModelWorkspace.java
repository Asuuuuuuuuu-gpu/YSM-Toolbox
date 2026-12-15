package vibeview.core;

import com.elfmcys.ysm.model.storage.PreviewStore;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.HashSet;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.CheckedInputStream;
import java.util.zip.ZipFile;

/** A private staging area for one request. No upload can choose an output or a host path. */
final class ModelWorkspace implements AutoCloseable {
    static final int LIMIT = 256 * 1024 * 1024;
    static final int MAX_FILES = 10_000;
    private static final Pattern DEVICE = Pattern.compile("(?i)(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\\..*)?");
    private final byte[] block = new byte[65536];
    final Path root;

    static final class TooLarge extends IOException {
        TooLarge() { super("上传文件或展开后的模型超过 256 MiB，或预览图超过 16 MiB"); }
    }

    ModelWorkspace() throws IOException {
        root = Files.createTempDirectory("ysm-toolbox-");
    }

    Path receive(InputStream body, String filename) throws IOException {
        var path = root.resolve(filename);
        copy(body, path, LIMIT);
        return path;
    }

    private long copy(InputStream input, Path path, long limit) throws IOException {
        long total = 0;
        try (var output = Files.newOutputStream(path, StandardOpenOption.CREATE_NEW)) {
            int count;
            while ((count = input.read(block)) != -1) {
                total += count;
                if (total > limit) throw new TooLarge();
                output.write(block, 0, count);
            }
        }
        return total;
    }

    Path unpack(Path upload) throws IOException {
        var names = new HashSet<String>();
        long remaining = LIMIT;
        int files = 0;
        try (var zip = new ZipFile(upload.toFile())) {
            var entries = zip.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName();
                boolean preview = name.equals("preview.png");
                if (!preview && !name.startsWith("model/")) throw new IOException("导出请求包含模型目录外的文件");
                if (!names.add(name.toLowerCase(Locale.ROOT))) throw new IOException("模型中有重名文件 " + name);
                if (entry.isDirectory()) continue;
                if (!preview && ++files > MAX_FILES) throw new IOException("单次最多导出 10000 个模型文件");
                var path = destination(name);
                long limit = preview ? PreviewStore.MAX_STORED_BYTES : remaining;
                if (entry.getSize() > limit) throw new TooLarge();
                Files.createDirectories(path.getParent());
                try (var input = new CheckedInputStream(zip.getInputStream(entry), new CRC32())) {
                    long size = copy(input, path, limit);
                    if (size != entry.getSize() || input.getChecksum().getValue() != entry.getCrc()) {
                        throw new IOException("文件校验失败 " + name);
                    }
                    if (!preview) remaining -= size;
                }
            }
        }
        return root.resolve("model");
    }

    private Path destination(String name) throws IOException {
        validateName(name);
        return root.resolve(name);
    }

    static void validateName(String name) throws IOException {
        if (name == null || name.length() > 8192 || name.chars().anyMatch(c -> c < 32 || "*?\"<>|".indexOf(c) >= 0))
            throw new IOException("模型文件路径无效");
        for (var part : name.split("/", -1)) {
            if (part.isBlank() || part.endsWith(".") || part.endsWith(" ") || part.contains("\\")
                || part.contains(":") || DEVICE.matcher(part).matches()) {
                throw new IOException("模型文件路径无效 " + name);
            }
        }
    }

    @Override
    public void close() throws IOException {
        Files.walkFileTree(root, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult postVisitDirectory(Path directory, IOException failure) throws IOException {
                if (failure != null) throw failure;
                Files.delete(directory);
                return FileVisitResult.CONTINUE;
            }
        });
    }
}
