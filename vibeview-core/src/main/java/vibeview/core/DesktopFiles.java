package vibeview.core;

import com.google.gson.Gson;
import com.google.gson.JsonParseException;
import com.sun.net.httpserver.HttpExchange;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardOpenOption.*;

/** Process-scoped grants issued by the native file picker. No path supplied
 * by the page can create or broaden a grant. */
final class DesktopFiles {
    private DesktopFiles() {}

    private static final Gson JSON = new Gson();
    private static final String SESSION = System.getenv("YSM_TOOLBOX_SESSION");
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Map<String, Grant> GRANTS = new ConcurrentHashMap<>();
    private static final int REGISTRATION_LIMIT = 2 * 1024 * 1024;
    private static final String MODEL = "choose.model", FOLDER = "choose.folder", OUTPUT = "choose.output";
    private static final Pattern INVALID = Pattern.compile("[\\x00-\\x1F\\\\/:*?\"<>|]");
    private static final Pattern DEVICE = Pattern.compile("(?i)con|prn|aux|nul|clock\\$|conin\\$|conout\\$|(?:com|lpt)[0-9¹²³]");

    private record Request(String type, List<String> paths) {}
    private record Selection(String id, String type, String name, String path) {}
    private record Grant(String id, String type, Path root, Object key, FileTime created) {
        boolean single() { return MODEL.equals(type); }
        String name() { return root.getFileName() != null ? root.getFileName().toString() : root.toString(); }
        boolean live() { return GRANTS.get(id) == this && !Thread.currentThread().isInterrupted(); }
        void checkRoot() throws IOException {
            if (!live()) throw new Rejected(403, "目录授权已释放");
            checkLocation();
        }
        void checkLocation() throws IOException {
            var attrs = inspect(root);
            if (attrs.isRegularFile() != single() || !Objects.equals(key, attrs.fileKey())
                || !created.equals(attrs.creationTime()) || !root.toRealPath().equals(root))
                throw new Rejected(403, "所选文件或目录已更换，请重新选择");
        }
    }

    private static final class Rejected extends IOException {
        final int status;
        Rejected(int status, String message) { super(message); this.status = status; }
    }

    private static String token() {
        var bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String header(HttpExchange e, String name) {
        var values = e.getRequestHeaders().get(name);
        return values != null && values.size() == 1 ? values.get(0) : "";
    }

    private static void requireDesktop(HttpExchange e) throws Rejected {
        if (SESSION == null || SESSION.isBlank()) throw new Rejected(403, "此操作仅供桌面版使用");
        if (!"POST".equals(e.getRequestMethod())) throw new Rejected(405, "请使用 POST 请求");
    }

    private static Grant grant(HttpExchange e, String name) throws Rejected {
        requireDesktop(e);
        if (!header(e, "Origin").equals("http://127.0.0.1:" + e.getLocalAddress().getPort()))
            throw new Rejected(403, "请求来源不匹配");
        var grant = GRANTS.get(header(e, name));
        if (grant == null) throw new Rejected(403, "授权不存在或已释放，请重新选择");
        return grant;
    }

    static void handle(HttpExchange e) throws IOException {
        e.getResponseHeaders().set("Cache-Control", "no-store");
        e.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        try {
            requireDesktop(e);
            String endpoint = e.getRequestURI().getPath();
            if ("/api/desktop/register".equals(endpoint) || "/api/desktop/locate".equals(endpoint)) {
                hostRequest(e, endpoint.endsWith("/locate"));
                return;
            }
            var grant = grant(e, "X-YSM-Grant");
            if ("/api/desktop/release".equals(endpoint)) {
                synchronized (grant) { GRANTS.remove(grant.id, grant); }
                e.sendResponseHeaders(204, -1);
                return;
            }
            if (OUTPUT.equals(grant.type)) throw new Rejected(403, "导出目录不提供读取权限");
            grant.checkRoot();
            switch (endpoint) {
                case "/api/desktop/scan" -> scan(e, grant);
                case "/api/desktop/read" -> read(e, grant);
                default -> throw new Rejected(404, "未知桌面操作");
            }
        } catch (Rejected error) {
            reject(e, error.status, error.getMessage());
        } catch (JsonParseException | InvalidPathException | CharacterCodingException error) {
            reject(e, 400, "选择信息或路径格式无效");
        } catch (NoSuchFileException error) {
            reject(e, 404, "文件已移动或删除，请重新扫描");
        } catch (AccessDeniedException | SecurityException error) {
            reject(e, 403, "没有权限访问该文件或目录");
        } catch (IOException error) {
            // A disconnected streaming response must stop immediately. It is
            // too late to append a second response or a warning to its bytes.
            reject(e, 422, "无法读取所选文件或目录，请检查文件是否可用");
        }
    }

    private static void reject(HttpExchange e, int code, String message) throws IOException {
        if (e.getResponseCode() != -1) return;
        var bytes = message.getBytes(StandardCharsets.UTF_8);
        e.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
        e.sendResponseHeaders(code, bytes.length);
        e.getResponseBody().write(bytes);
    }

    private static void hostRequest(HttpExchange e, boolean locate) throws IOException {
        if (!MessageDigest.isEqual(SESSION.getBytes(StandardCharsets.UTF_8),
            header(e, "X-YSM-Session").getBytes(StandardCharsets.UTF_8)))
            throw new Rejected(403, "桌面会话验证失败");
        if (!"application/json".equalsIgnoreCase(header(e, "Content-Type").split(";", 2)[0].trim()))
            throw new Rejected(415, "需要 JSON 格式的选择信息");
        var bytes = e.getRequestBody().readNBytes(REGISTRATION_LIMIT + 1);
        if (bytes.length > REGISTRATION_LIMIT) throw new Rejected(413, "选择的文件过多，请分批打开");
        var body = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes));
        if (locate) {
            record Location(String grant, String path) {}
            var query = JSON.fromJson(body.toString(), Location.class);
            if (query == null || query.grant == null || query.path == null)
                throw new Rejected(400, "缺少模型位置信息");
            var grant = GRANTS.get(query.grant);
            if (grant == null || OUTPUT.equals(grant.type)) throw new Rejected(403, "请重新选择模型或文件夹");
            grant.checkRoot();
            Path target = query.path.isEmpty() && !grant.single() ? grant.root : selectedPath(grant, query.path);
            var attrs = inspect(target);
            var real = target.toRealPath();
            if (!real.startsWith(grant.root) || !real.equals(target) ||
                (!attrs.isDirectory() && !isModel(real.getFileName().toString())))
                throw new Rejected(403, "无法定位到所选模型或目录");
            grant.checkRoot();
            byte[] reply = JSON.toJson(Map.of("path", real.toString(), "folder", attrs.isDirectory())).getBytes(StandardCharsets.UTF_8);
            e.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            e.sendResponseHeaders(200, reply.length);
            e.getResponseBody().write(reply);
            return;
        }
        var request = JSON.fromJson(body.toString(), Request.class);
        if (request == null || request.type == null || !Set.of(MODEL, FOLDER, OUTPUT).contains(request.type)
            || request.paths == null || request.paths.isEmpty())
            throw new Rejected(400, "请选择有效的模型文件或目录");

        var pending = new ArrayList<Grant>();
        var result = new ArrayList<Selection>();
        for (var value : request.paths) {
            if (value == null || value.isBlank() || value.replace('\\', '/').matches("^//[.?]/.*"))
                throw new Rejected(400, "请选择本地绝对路径");
            var selected = Path.of(value);
            if (!selected.isAbsolute()) throw new Rejected(400, "请选择本地绝对路径");
            for (var element : selected) checkName(element.toString());
            BasicFileAttributes attrs;
            try {
                attrs = inspect(selected);
            } catch (Rejected link) {
                if (request.paths.size() == 1) throw link;
                continue;
            }
            var path = selected.toRealPath();
            var grant = new Grant(token(), request.type, path, attrs.fileKey(), attrs.creationTime());
            if (grant.single() ? !attrs.isRegularFile() || !isModel(grant.name()) : !attrs.isDirectory())
                throw new Rejected(400, "请选择目录，或选择 .zip、.7z、.ysm、.mxc 格式的模型文件");
            pending.add(grant);
            result.add(new Selection(grant.id, grant.type, grant.name(), grant.root.toString()));
        }
        if (pending.isEmpty()) throw new Rejected(403, "所选文件或目录均为链接或重解析点");
        var reply = JSON.toJson(result).getBytes(StandardCharsets.UTF_8);
        if (reply.length > REGISTRATION_LIMIT) throw new Rejected(413, "选择的文件过多，请分批打开");
        boolean delivered = false;
        try {
            for (var item : pending) GRANTS.put(item.id, item);
            e.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            e.sendResponseHeaders(200, reply.length);
            e.getResponseBody().write(reply);
            e.getResponseBody().flush();
            delivered = true;
        } finally {
            if (!delivered) for (var item : pending) GRANTS.remove(item.id, item);
        }
    }

    private static boolean isModel(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".zip") || lower.endsWith(".7z") || lower.endsWith(".ysm") || lower.endsWith(".mxc");
    }

    private static void checkName(String part) throws Rejected {
        int dot = part.indexOf('.');
        String stem = dot < 0 ? part : part.substring(0, dot);
        if (part.isBlank() || part.endsWith(".") || part.endsWith(" ") || INVALID.matcher(part).find()
            || DEVICE.matcher(stem.stripTrailing()).matches() || !StandardCharsets.UTF_8.newEncoder().canEncode(part))
            throw new Rejected(400, "文件名或路径包含无效字符");
    }

    private static boolean ignored(String name) {
        return ".git".equalsIgnoreCase(name) || "node_modules".equalsIgnoreCase(name);
    }

    private static BasicFileAttributes attributes(Path path) throws IOException {
        var attrs = Files.readAttributes(path, BasicFileAttributes.class, NOFOLLOW_LINKS);
        // Windows directory junctions have both isDirectory() and isOther().
        if (attrs.isSymbolicLink() || attrs.isOther() || !(attrs.isRegularFile() || attrs.isDirectory()))
            throw new Rejected(403, "跳过链接、重解析点或设备");
        return attrs;
    }

    private static BasicFileAttributes inspect(Path absolute) throws IOException {
        var current = absolute.getRoot();
        var attrs = attributes(current);
        for (var part : absolute) {
            current = current.resolve(part);
            attrs = attributes(current);
        }
        return attrs;
    }

    private static boolean sameFile(BasicFileAttributes before, BasicFileAttributes after) {
        return after.isRegularFile() && before.creationTime().equals(after.creationTime())
            && Objects.equals(before.fileKey(), after.fileKey());
    }

    // The browser uses encodeURIComponent, not form encoding. A literal
    // plus sign remains a plus sign. Decode exactly once and reject bad UTF-8.
    private static String decode(HttpExchange e, String key) throws IOException {
        var raw = header(e, key);
        var output = ByteBuffer.allocate(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '%' && i + 2 < raw.length()) {
                int high = Character.digit(raw.charAt(++i), 16);
                int low = Character.digit(raw.charAt(++i), 16);
                if (high < 0 || low < 0) throw new Rejected(400, "路径编码无效");
                output.put((byte) (high * 16 + low));
            } else if (c < 128 && c != '%') output.put((byte) c);
            else throw new Rejected(400, "路径编码无效");
        }
        return StandardCharsets.UTF_8.newDecoder().decode(output.flip()).toString();
    }

    private static void scan(HttpExchange e, Grant grant) throws IOException {
        // A model refresh only needs its own subtree (or the containing archive).
        // Keep names relative to the original grant so reads retain the same checks.
        var start = e.getRequestHeaders().containsKey("X-YSM-Path")
            ? selectedPath(grant, decode(e, "X-YSM-Path")) : grant.root;
        var attrs = inspect(start);
        if (!start.toRealPath().startsWith(grant.root)) throw new Rejected(403, "超出所选目录");
        e.getResponseHeaders().set("Content-Type", "application/x-ndjson; charset=utf-8");
        e.sendResponseHeaders(200, 0);
        var writer = new BufferedWriter(new OutputStreamWriter(e.getResponseBody(), StandardCharsets.UTF_8));
        new Scanner(grant, writer).run(start, attrs);
        writer.flush();
    }

    private static final class Scanner {
        final Grant grant;
        final BufferedWriter writer;
        final Deque<Path> pending = new ArrayDeque<>();
        int count;
        long flushed;

        Scanner(Grant grant, BufferedWriter writer) {
            this.grant = grant;
            this.writer = writer;
        }

        void run(Path start, BasicFileAttributes attrs) throws IOException {
            if (attrs.isRegularFile()) {
                file(grant.single() ? grant.name() : relative(start), attrs);
                return;
            }
            pending.push(start);
            while (grant.live() && !pending.isEmpty()) {
                var directory = pending.pop();
                DirectoryStream<Path> stream;
                try {
                    inspect(directory);
                    stream = Files.newDirectoryStream(directory);
                } catch (IOException | SecurityException problem) {
                    warn(directory, "无法打开目录");
                    continue;
                }
                try (stream) {
                    for (var child : stream) {
                        if (!grant.live()) return;
                        String name = child.getFileName().toString();
                        if (ignored(name)) continue;
                        BasicFileAttributes childAttrs;
                        try {
                            checkName(name);
                            childAttrs = attributes(child);
                            if (!Files.isReadable(child)) throw new AccessDeniedException(name);
                        } catch (IOException | SecurityException problem) {
                            warn(child, problem instanceof Rejected ? problem.getMessage() : "无权读取或文件已移动");
                            continue;
                        }
                        if (childAttrs.isDirectory()) pending.push(child);
                        else file(relative(child), childAttrs);
                    }
                } catch (DirectoryIteratorException problem) {
                    warn(directory, "目录读取中断");
                }
            }
        }

        String relative(Path path) {
            return grant.root.relativize(path).toString().replace('\\', '/');
        }

        void warn(Path path, String reason) throws IOException {
            line(Map.of("warning", reason + " · " + (path.equals(grant.root) ? grant.name() : relative(path))));
        }

        void file(String name, BasicFileAttributes attrs) throws IOException {
            line(List.of(name, attrs.size(), attrs.lastModifiedTime().toMillis()));
        }

        void line(Object value) throws IOException {
            writer.write(JSON.toJson(value));
            writer.write('\n');
            long now = System.nanoTime();
            if (++count == 1 || count % 64 == 0 || now - flushed >= 100_000_000L) {
                writer.flush();
                flushed = now;
            }
        }
    }

    private static Path selectedPath(Grant grant, String relative) throws IOException {
        Path file = grant.root;
        if (grant.single()) {
            if (!relative.equals(grant.name())) throw new Rejected(403, "只允许读取所选模型");
        } else {
            for (String segment : relative.split("/", -1)) {
                checkName(segment);
                if (ignored(segment)) throw new Rejected(403, "该目录已跳过");
                file = file.resolve(segment);
            }
        }
        return file;
    }

    private static void read(HttpExchange e, Grant grant) throws IOException {
        String relative = decode(e, "X-YSM-Path");
        Path file = selectedPath(grant, relative);
        var attrs = inspect(file);
        if (!attrs.isRegularFile() || !file.toRealPath().startsWith(grant.root))
            throw new Rejected(403, "请选择授权范围内的普通文件");
        try (var input = FileChannel.open(file, READ, NOFOLLOW_LINKS)) {
            grant.checkRoot();
            var current = inspect(file);
            if (!sameFile(attrs, current) || !file.toRealPath().startsWith(grant.root))
                throw new Rejected(403, "文件已经更换，请重新扫描");
            long size = size(input);
            String stamp = header(e, "X-YSM-Stamp");
            if (!stamp.isEmpty() && !stamp.equals(size + "-" + current.lastModifiedTime().toMillis()))
                throw new Rejected(409, "文件已变化，请刷新模型或列表 · " + relative);
            e.getResponseHeaders().set("Content-Type", "application/octet-stream");
            e.sendResponseHeaders(200, size == 0 ? -1 : size);
            if (size > 0) copy(grant, input, java.nio.channels.Channels.newChannel(e.getResponseBody()), size);
        }
    }

    private static long size(FileChannel input) throws IOException {
        long size = input.size();
        if (size > ModelWorkspace.LIMIT) throw new Rejected(413, "单个文件不能超过 256 MiB");
        return size;
    }

    private static void copy(Grant grant, FileChannel source, java.nio.channels.WritableByteChannel target, long size)
        throws IOException {
        var block = ByteBuffer.allocate(64 * 1024);
        while (size > 0) {
            if (!grant.live()) throw new Rejected(403, "授权已释放");
            block.clear().limit((int) Math.min(size, block.capacity()));
            int n = source.read(block);
            if (n < 0) throw new IOException("源文件在传输期间发生变化");
            block.flip();
            while (block.hasRemaining()) target.write(block);
            size -= n;
        }
    }

    /** Only PreviewServer calls this with the already verified export. There is
     * deliberately no HTTP endpoint accepting arbitrary output bytes. */
    static Path save(HttpExchange e, Path verifiedFile, ModelFormat format) throws IOException {
        var grant = grant(e, "X-YSM-Output");
        if (!OUTPUT.equals(grant.type)) throw new Rejected(403, "请选择导出目录");
        String name = decode(e, "X-YSM-Name");
        checkName(name);
        String extension = format == ModelFormat.MXC ? ".mxc" : ".ysm";
        if (!name.toLowerCase(Locale.ROOT).endsWith(extension) || name.length() > 255
            || name.substring(0, name.length() - extension.length()).isBlank())
            throw new Rejected(400, "文件名需要有效的 " + extension + " 后缀");
        grant.checkRoot();
        var temporary = grant.root.resolve(".ysm-toolbox-" + token() + ".tmp");
        BasicFileAttributes staged = null;
        try {
            try (var source = FileChannel.open(verifiedFile, READ, NOFOLLOW_LINKS)) {
                long size = size(source);
                try (var output = FileChannel.open(temporary, CREATE_NEW, WRITE, NOFOLLOW_LINKS)) {
                    staged = attributes(temporary);
                    copy(grant, source, output, size);
                    output.force(true);
                }
            }
            return publish(grant, temporary, staged, name);
        } catch (IOException | RuntimeException failure) {
            if (staged != null) {
                try {
                    grant.checkLocation();
                    if (sameFile(staged, attributes(temporary))) Files.deleteIfExists(temporary);
                } catch (IOException cleanup) {
                    failure.addSuppressed(cleanup);
                }
            }
            throw failure;
        }
    }

    private static Path publish(Grant grant, Path temporary, BasicFileAttributes staged, String name) throws IOException {
        int dot = name.lastIndexOf('.');
        for (int index = 1; index > 0; index++) {
            String suffix = (index > 1 ? " (" + index + ")" : "") + name.substring(dot);
            int end = Math.min(dot, 255 - suffix.length());
            if (Character.isHighSurrogate(name.charAt(end - 1))) end--;
            var target = grant.root.resolve(name.substring(0, end) + suffix);
            synchronized (grant) {
                grant.checkRoot();
                if (!sameFile(staged, attributes(temporary))) throw new IOException("导出临时文件已更换");
                try {
                    // On Windows ATOMIC_MOVE implies REPLACE_EXISTING. A plain
                    // same-directory move refuses collisions at the rename itself.
                    return Files.move(temporary, target);
                } catch (FileAlreadyExistsException collision) {
                    // Retry with the next suffix, leaving the existing entry unchanged.
                }
            }
        }
        throw new IOException("同名文件过多，请修改导出名称");
    }
}
