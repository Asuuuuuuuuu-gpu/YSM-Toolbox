package vibeview.core;

import com.google.gson.Gson;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import static java.net.http.HttpRequest.BodyPublishers.*;
import static java.net.http.HttpResponse.BodyHandlers.*;
import static java.nio.file.StandardOpenOption.*;

/** Loopback integration checks. Only a fixed server-side fixture can reach
 * save(), and all files live in an automatically discarded workspace. */
public final class DesktopFilesCheck {
    private static final String SESSION = "YSM_TOOLBOX_SESSION";
    private static final Gson JSON = new Gson();
    private static final String SECRET = UUID.randomUUID().toString();
    private static final String DIR = "模型 库+%";
    private static final String FILE = "示例 模型+%.YsM";
    private static final String RELATIVE = "作者/子目录/" + FILE;
    private static final byte[] SAMPLE = "模型文件\u0000ABC".getBytes(StandardCharsets.UTF_8);
    private final HttpClient client = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
        .connectTimeout(Duration.ofSeconds(5)).build();
    private String origin;
    private Path source;
    private volatile CountDownLatch cancellation;

    public static void main(String[] args) throws Exception {
        if (args.length == 0) {
            for (boolean enabled : new boolean[]{false, true}) {
                var java = Path.of(System.getProperty("java.home"), "bin",
                    System.getProperty("os.name").startsWith("Windows") ? "java.exe" : "java");
                var process = new ProcessBuilder(java.toString(), "-Dfile.encoding=UTF-8", "-cp",
                    System.getProperty("java.class.path"), DesktopFilesCheck.class.getName(), Boolean.toString(enabled));
                if (enabled) process.environment().put(SESSION, SECRET);
                else process.environment().remove(SESSION);
                var child = process.inheritIO().start();
                if (!child.waitFor(75, TimeUnit.SECONDS)) {
                    child.destroyForcibly();
                    throw new AssertionError("Desktop checks timed out");
                }
                if (child.exitValue() != 0) throw new AssertionError("Desktop mode: " + enabled);
            }
        } else new DesktopFilesCheck().run(Boolean.parseBoolean(args[0]));
    }

    private void run(boolean enabled) throws Exception {
        try (var workspace = new ModelWorkspace()) {
            var root = workspace.root;
            source = Files.write(root.resolve("verified.mxc"), SAMPLE);
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 16);
            var pool = Executors.newFixedThreadPool(4);
            server.setExecutor(pool);
            server.createContext("/api/desktop/", this::desktop);
            server.createContext("/checked/", this::save);
            var web = Files.createDirectory(root.resolve("web")).toRealPath();
            server.createContext("/", PreviewServer.webFiles(web));
            origin = "http://127.0.0.1:" + server.getAddress().getPort();
            server.start();
            try {
                if (!enabled) {
                    checkPortraits(web);
                    expect(register("choose.folder", List.of(root.toString()), "any", "application/json"), 403);
                    expect(post("scan", "guess"), 403);
                    expect(saveRequest("guess", "one.mxc", true), 422);
                    System.out.println("Desktop files: unavailable without host session");
                } else check(root);
            } finally {
                server.stop(0);
                pool.shutdownNow();
            }
        }
    }

    private void desktop(HttpExchange e) throws IOException {
        var latch = cancellation;
        try (e) {
            DesktopFiles.handle(e);
        } finally {
            if (latch != null && e.getRequestURI().getPath().endsWith("/scan")) latch.countDown();
        }
    }

    private void save(HttpExchange e) throws IOException {
        try (e) {
            Path saved;
            try {
                var format = e.getRequestURI().getPath().endsWith("/mxc") ? ModelFormat.MXC : ModelFormat.YSM_V2;
                saved = DesktopFiles.save(e, source, format);
            } catch (IOException error) {
                e.sendResponseHeaders(422, -1);
                return;
            }
            var message = saved.toString().getBytes(StandardCharsets.UTF_8);
            e.sendResponseHeaders(200, message.length);
            e.getResponseBody().write(message);
        }
    }

    private HttpRequest.Builder request(String endpoint) {
        return HttpRequest.newBuilder(URI.create(origin + endpoint)).timeout(Duration.ofSeconds(15));
    }

    private HttpRequest register(String type, List<String> paths, String secret, String mime) {
        return request("/api/desktop/register").header("Content-Type", mime).header("X-YSM-Session", secret)
            .POST(ofString(JSON.toJson(Map.of("type", type, "paths", paths)))).build();
    }

    private HttpRequest register(String type, Path... paths) {
        return register(type, Arrays.stream(paths).map(Path::toString).toList(), System.getenv(SESSION),
            "application/json; charset=utf-8");
    }

    private HttpRequest locate(String id, String path) {
        return request("/api/desktop/locate").header("Content-Type", "application/json")
            .header("X-YSM-Session", System.getenv(SESSION))
            .POST(ofString(JSON.toJson(Map.of("grant",id,"path",path)))).build();
    }

    private String allow(String type, Path path) throws Exception {
        var selections = JsonParser.parseString(text(register(type, path))).getAsJsonArray();
        if (selections.size() != 1) throw new AssertionError("Selection count");
        var selection = selections.get(0).getAsJsonObject();
        String id = selection.get("id").getAsString();
        if (!id.matches("[a-zA-Z0-9_-]{43}") || !selection.get("type").getAsString().equals(type)
            || !selection.get("name").getAsString().equals(path.getFileName().toString())
            || !Path.of(selection.get("path").getAsString()).equals(path.toRealPath()))
            throw new AssertionError("Grant metadata");
        return id;
    }

    private HttpRequest post(String operation, String id) {
        return request("/api/desktop/" + operation).header("Origin", origin)
            .header("X-YSM-Grant", id).POST(noBody()).build();
    }

    private static String encoded(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private HttpRequest read(String id, String path) {
        return readEncoded(id, encoded(path));
    }

    private HttpRequest scanAt(String id, String path) {
        return HttpRequest.newBuilder(post("scan", id), (key, value) -> true)
            .header("X-YSM-Path", encoded(path)).build();
    }

    private HttpRequest readEncoded(String id, String path) {
        return request("/api/desktop/read").header("Origin", origin).header("X-YSM-Grant", id)
            .header("X-YSM-Path", path).POST(noBody()).build();
    }

    private HttpRequest saveRequest(String output, String name, boolean mxc) {
        return request("/checked/" + (mxc ? "mxc" : "ysm")).header("Origin", origin)
            .header("X-YSM-Output", output).header("X-YSM-Name", encoded(name)).POST(noBody()).build();
    }

    private byte[] expect(HttpRequest request, int code) throws Exception {
        var result = client.send(request, ofByteArray());
        if (result.statusCode() != code) throw new AssertionError(request.uri() + " expected " + code
            + " got " + result.statusCode() + ": " + new String(result.body(), StandardCharsets.UTF_8));
        return result.body();
    }

    private String text(HttpRequest request) throws Exception {
        return new String(expect(request, 200), StandardCharsets.UTF_8);
    }

    private void checkPortraits(Path web) throws Exception {
        var index = request("/portraits/index.json").GET().build();
        if (!text(index).equals("[]")) throw new AssertionError("Missing portrait directory");
        var dir = Files.createDirectory(web.resolve("portraits"));
        if (!text(index).equals("[]")) throw new AssertionError("Empty portrait directory");
        var files = List.of("角色 1 +#%.PNG", "角色 2.webp", "角色 10.jpg", "角色 11.JPEG");
        var types = List.of("image/png", "image/webp", "image/jpeg", "image/jpeg");
        for (String name : files) Files.write(dir.resolve(name), SAMPLE);
        Files.writeString(dir.resolve("index.json"), "ignore stale manifest");
        Files.writeString(dir.resolve("other.html"), "unsupported");
        Files.write(Files.createDirectory(dir.resolve("nested")).resolve("ignored.png"), SAMPLE);
        Files.write(web.resolve("unrelated.png"), SAMPLE);
        if (!JSON.toJson(files).equals(text(index))) throw new AssertionError("Portrait order or scope");
        for (int i = 0; i < files.size(); i++) {
            var req = request("/portraits/" + encoded(files.get(i))).GET().build();
            var result = client.send(req, ofByteArray());
            if (result.statusCode() != 200 || !Arrays.equals(SAMPLE, result.body()) ||
                !result.headers().firstValue("Content-Type").orElse("").equals(types.get(i)))
                throw new AssertionError("Portrait response " + files.get(i));
        }
        for (String invalid : List.of("other.html", "nested/ignored.png", "%2e%2e/unrelated.png", "..%5Cunrelated.png"))
            expect(request("/portraits/" + invalid).GET().build(), 404);
        expect(request("/portraits/index.json").POST(noBody()).build(), 405);
        System.out.println("Local portrait discovery, ordering, encoded paths and image types passed");
    }

    private void check(Path root) throws Exception {
        var folder = Files.createDirectory(root.resolve(DIR));
        var output = Files.createDirectory(root.resolve("导出目录"));
        Files.createDirectories(folder.resolve("作者/子目录"));
        var file = Files.write(folder.resolve(RELATIVE), SAMPLE);
        var extra = Files.createFile(folder.resolve("zero.zip"));
        var pack = Files.write(folder.resolve("desktop.mxc"), SAMPLE);
        var plain = Files.writeString(folder.resolve("ysm.json"), "{}");
        for (var skip : List.of(".git", "node_modules"))
            Files.write(Files.createDirectory(folder.resolve(skip)).resolve("hidden.ysm"), SAMPLE);

        expect(register("choose.folder", List.of(folder.toString()), "other", "application/json"), 403);
        expect(register("choose.folder", List.of(folder.toString()), System.getenv(SESSION), "text/plain"), 415);
        expect(register("choose.other", folder), 400);
        expect(register("choose.folder", Path.of("relative")), 400);
        expect(register("choose.folder", file), 400);
        expect(register("choose.output", file), 400);
        expect(register("choose.model", folder), 400);
        expect(register("choose.model", plain), 400);
        expect(register("choose.model", file, plain), 400);
        expect(register("choose.model", List.of("\\\\?\\C:\\device.ysm"), System.getenv(SESSION),
            "application/json"), 400);
        var batch = JsonParser.parseString(text(register("choose.model", file, extra, pack))).getAsJsonArray();
        if (batch.size() != 3) throw new AssertionError("Multi-selection");
        for (var record : batch) expect(post("release", record.getAsJsonObject().get("id").getAsString()), 204);

        String folderId = allow("choose.folder", folder);
        String modelId = allow("choose.model", file);
        String outputId = allow("choose.output", output);
        var located = JsonParser.parseString(text(locate(folderId,RELATIVE))).getAsJsonObject();
        if (located.get("folder").getAsBoolean() || !Path.of(located.get("path").getAsString()).equals(file.toRealPath()))
            throw new AssertionError("Unexpected location");
        for (var dir : List.of("", "作者/子目录"))
            if (!JsonParser.parseString(text(locate(folderId,dir))).getAsJsonObject().get("folder").getAsBoolean())
                throw new AssertionError("Missing directory");
        expect(locate(modelId,FILE),200);
        expect(locate(folderId,"zero.zip"),200);
        expect(locate(modelId,"desktop.mxc"),403);
        expect(locate(outputId,""),403);
        expect(locate(folderId,"ysm.json"),403);
        expect(locate(folderId,"../other"),400);
        expect(locate(folderId,".git/hidden.ysm"),403);
        expect(post("locate",folderId),403);
        expect(request("/api/desktop/scan").GET().build(), 405);
        expect(request("/api/desktop/scan").header("X-YSM-Grant", folderId).POST(noBody()).build(), 403);
        expect(request("/api/desktop/read").header("X-YSM-Grant", folderId).header("Origin", origin + ".other")
            .header("X-YSM-Path", "ysm.json").POST(noBody()).build(), 403);
        expect(request("/api/desktop/release").header("Origin", "http://127.0.0.1:1")
            .header("X-YSM-Grant", folderId).POST(noBody()).build(), 403);
        expect(post("scan", "unknown"), 403);
        expect(post("scan", outputId), 403);
        expect(read(outputId, "file.mxc"), 403);
        expect(read(modelId, "desktop.mxc"), 403);
        expect(read(folderId, "gone.ysm"), 404);
        expect(read(folderId, ".git/hidden.ysm"), 403);
        expect(read(folderId, "node_modules/hidden.ysm"), 403);
        expect(read(folderId, "作者"), 403);
        for (var invalid : List.of("../verified.mxc", "./desktop.mxc", "作者/../desktop.mxc",
            "作者//desktop.mxc", "作者\\子目录\\" + FILE, "desktop.mxc:stream", "con.ysm", "COM1.zip",
            "Aux .txt", "LPT¹.mxc", "Z:/file", "/file", "//server/share", "trailing.", "a\u0000b"))
            expect(read(folderId, invalid), 400);
        for (var invalid : List.of("%", "%ZZ", "%C0%AF", "bad%F0%9F")) expect(readEncoded(folderId, invalid), 400);

        var lines = text(post("scan", folderId)).lines().map(JsonParser::parseString).toList();
        if (lines.size() != 4) throw new AssertionError("Folders omitted or not skipped: " + lines);
        var row = lines.stream().map(it -> it.getAsJsonArray())
            .filter(it -> it.get(0).getAsString().equals(RELATIVE)).findFirst().orElseThrow();
        for (var path : List.of("作者/子目录", RELATIVE)) {
            var refreshed = text(scanAt(folderId, path)).lines().map(JsonParser::parseString).toList();
            if (!refreshed.equals(List.of(row))) throw new AssertionError("Scoped refresh " + refreshed);
        }
        expect(scanAt(folderId, "../verified.mxc"), 400);
        expect(scanAt(folderId, ".git"), 403);
        expect(scanAt(modelId, "desktop.mxc"), 403);
        expect(scanAt(folderId, "missing.zip"), 404);
        if (row.get(1).getAsLong() != SAMPLE.length || row.get(2).getAsLong() != Files.getLastModifiedTime(file).toMillis())
            throw new AssertionError("Incorrect streamed metadata");
        var stale = HttpRequest.newBuilder(read(folderId, RELATIVE), (k, v) -> true)
            .header("X-YSM-Stamp", SAMPLE.length + "-" + (row.get(2).getAsLong() - 1)).build();
        expect(stale, 409);
        var fresh = HttpRequest.newBuilder(read(folderId, RELATIVE), (k, v) -> true)
            .header("X-YSM-Stamp", SAMPLE.length + "-" + row.get(2).getAsLong()).build();
        expect(fresh, 200);
        var single = text(post("scan", modelId)).lines().toList();
        if (single.size() != 1 || !JsonParser.parseString(single.get(0)).getAsJsonArray().get(0).getAsString().equals(FILE))
            throw new AssertionError("Single model scan");
        if (!Arrays.equals(expect(read(modelId, FILE), 200), SAMPLE)
            || !Arrays.equals(expect(read(folderId, RELATIVE), 200), SAMPLE)
            || !Arrays.equals(expect(readEncoded(folderId, encoded(RELATIVE).replace("%2B", "+")), 200), SAMPLE)
            || expect(read(folderId, "zero.zip"), 200).length != 0)
            throw new AssertionError("Binary response changed");
        var large = folder.resolve("too-large.zip");
        try (var sparse = FileChannel.open(large, CREATE_NEW, WRITE, SPARSE)) {
            sparse.position(ModelWorkspace.LIMIT).write(ByteBuffer.wrap(new byte[]{1}));
        }
        expect(read(folderId, "too-large.zip"), 413);

        checkLinks(root, folder, folderId);
        checkCancellation(folder, folderId);
        checkOutput(folderId, outputId, output);
        expect(post("release", folderId), 204);
        expect(post("release", modelId), 204);
        expect(locate(modelId,FILE),403);
        expect(post("scan", folderId), 403);
        expect(read(modelId, FILE), 403);
        System.out.println("Desktop files: grants, origins, paths, streaming, size limits, release and safe save OK");
    }

    private void checkLinks(Path root, Path folder, String folderId) throws Exception {
        var link = Files.createDirectory(folder.resolve("链接"));
        var oldFolder = allow("choose.folder", link);
        var oldOutput = allow("choose.output", link);
        Files.move(link, root.resolve("之前的目录"));
        var outside = Files.createDirectory(root.resolve("未授权"));
        Files.write(outside.resolve("verified.mxc"), SAMPLE);
        try {
            Files.createSymbolicLink(link, outside);
        } catch (IOException | UnsupportedOperationException denied) {
            // A junction does not require the Windows symlink privilege. It
            // also exercises the case where isDirectory() and isOther() are true.
            if (!System.getProperty("os.name").startsWith("Windows")) throw denied;
            var shell = Path.of(System.getenv("SystemRoot"), "System32", "cmd.exe");
            // Both arguments are fixed fixture names. Keep the temp path out of cmd's expansion rules.
            var setup = new ProcessBuilder(shell.toString(), "/d", "/c", "mklink", "/J",
                link.getFileName().toString(), folder.relativize(outside).toString()).directory(folder.toFile());
            setup.environment().remove(SESSION);
            setup.redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.INHERIT);
            if (setup.start().waitFor() != 0) throw new AssertionError("Test junction unavailable");
        }
        try {
            expect(read(folderId, "链接/verified.mxc"), 403);
            expect(scanAt(folderId, "链接"), 403);
            expect(read(oldFolder, "verified.mxc"), 403);
            expect(post("scan", oldFolder), 403);
            expect(saveRequest(oldOutput, "escaped.mxc", true), 422);
            if (Files.exists(outside.resolve("escaped.mxc"))) throw new AssertionError("Moved grant followed a junction");
            expect(post("release", oldFolder), 204);
            expect(post("release", oldOutput), 204);
            expect(register("choose.folder", link), 403);
            expect(register("choose.output", link), 403);
            expect(register("choose.model", link.resolve("verified.mxc")), 403);
            var valid = JsonParser.parseString(text(register("choose.model", link.resolve("verified.mxc"),
                folder.resolve(RELATIVE)))).getAsJsonArray();
            if (valid.size() != 1) throw new AssertionError("Multi-selection must ignore reparse points");
            expect(post("release", valid.get(0).getAsJsonObject().get("id").getAsString()), 204);
            var warnings = text(post("scan", folderId)).lines().map(JsonParser::parseString)
                .filter(v -> v.isJsonObject() && v.getAsJsonObject().has("warning")).count();
            if (warnings != 1) throw new AssertionError("Missing link warning");
            System.out.println("Desktop files: directory reparse point and child access rejected");
        } finally {
            Files.deleteIfExists(link);
        }
    }

    private void checkCancellation(Path folder, String id) throws Exception {
        var many = Files.createDirectory(folder.resolve("批量"));
        for (int i = 0; i < 512; i++) Files.createFile(many.resolve("模型-" + i + ".zip"));
        cancellation = new CountDownLatch(1);
        var scan = client.send(post("scan", id), ofInputStream());
        try (var body = scan.body()) {
            if (scan.statusCode() != 200 || body.read() != '['
                || !scan.headers().firstValue("Content-Type").orElse("").startsWith("application/x-ndjson"))
                throw new AssertionError("No progress on scan");
        }
        if (!cancellation.await(10, TimeUnit.SECONDS)) throw new AssertionError("Scan did not stop");
        cancellation = null;
        if (!text(read(id, "ysm.json")).equals("{}")) throw new AssertionError("Cancelled scan revoked the grant");
    }

    private void checkOutput(String inputId, String id, Path output) throws Exception {
        expect(saveRequest(inputId, "file.mxc", true), 422);
        expect(request("/checked/mxc").header("Origin", "null").header("X-YSM-Output", id)
            .header("X-YSM-Name", "file.mxc").POST(noBody()).build(), 422);
        for (var name : List.of("a.ysm", "a.zip", "stdout", ".mxc", "sub/name.mxc", "sub\\name.mxc", "../name.mxc",
            "AUX.mxc", "con .mxc", "a:temp.mxc", "a.mxc.", "file|name.mxc", "a".repeat(252)+".mxc"))
            expect(saveRequest(id, name, true), 422);
        var old = Files.writeString(output.resolve("狐狸 +%.mxc"), "preserve");
        var second = output.resolve("狐狸 +% (2).mxc");
        if (!Path.of(text(saveRequest(id, "狐狸 +%.mxc", true))).equals(second)
            || !Files.readString(old).equals("preserve") || !Arrays.equals(SAMPLE, Files.readAllBytes(second)))
            throw new AssertionError("Data was overwritten or destination was not returned");
        var pending = new ArrayList<CompletableFuture<HttpResponse<String>>>();
        for (int i = 0; i < 8; i++) pending.add(client.sendAsync(saveRequest(id, "并发.ysm", false), ofString()));
        var paths = new HashSet<Path>();
        for (var request : pending) {
            var result = request.get(15, TimeUnit.SECONDS);
            if (result.statusCode() != 200 || !paths.add(Path.of(result.body()))
                || !Arrays.equals(SAMPLE, Files.readAllBytes(Path.of(result.body()))))
                throw new AssertionError("Concurrent export collision");
        }
        if (System.getProperty("os.name").startsWith("Windows")) {
            // A Windows byte-range lock permits opening the source, then
            // fails the read after the temporary destination has been created.
            try (var channel = FileChannel.open(source, WRITE); var lock = channel.lock()) {
                expect(saveRequest(id, "锁定.mxc", true), 422);
            }
        }
        try (var stream = Files.list(output)) {
            if (stream.count() != 10) throw new AssertionError("Unexpected output or temporary files");
        }
        expect(post("release", id), 204);
        expect(saveRequest(id, "another.mxc", true), 422);
    }
}
