package vibeview.core;

import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.format.schema.model.ModelFileView;
import com.elfmcys.ysm.natives.NativeRuntime;
import com.elfmcys.ysm.natives.legacy.LegacyInspection;
import com.elfmcys.ysm.natives.legacy.LegacyModelImporter;
import com.google.gson.Gson;
import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public final class PreviewServer {
    private static final Gson JSON = new Gson();
    public static void main(String[] args) throws Exception {
        NativeRuntime.load(Path.of(args[0]).toRealPath().toString());
        NativeRuntime.initialize(new NativeRuntime.JavaConfig(4));
        PhysicsService.configure(Path.of(args[0]).toRealPath().resolveSibling("toolbox-physics.dll"));
        System.setProperty("sun.net.httpserver.nodelay", "true");
        var root = Path.of(args[1]).toRealPath();
        var server = bindLoopback(Integer.parseInt(args[2]));
        server.createContext("/api/", PreviewServer::handleModel);
        server.createContext("/", webFiles(root));
        // A bounded pool keeps folder enumeration and cancellation independent
        // from animation frames, and caps concurrent native work.
        server.setExecutor(java.util.concurrent.Executors.newFixedThreadPool(6));
        server.start();
        System.out.println("YSM Toolbox http://127.0.0.1:" + server.getAddress().getPort());
    }

    static HttpHandler webFiles(Path root) {
        var portraits = root.resolve("portraits");
        return exchange -> {
            try (exchange) {
                if (!"GET".equals(exchange.getRequestMethod())) { send(exchange,405,"Use GET"); return; }
                var path = exchange.getRequestURI().getPath();
                if (path.equals("/portraits/index.json")) {
                    sendJson(exchange, 200, Portraits.names(portraits));
                    return;
                }
                Path file;
                try {
                    if (!path.startsWith("/") || path.contains("\\") || path.contains(":") || path.contains("//")) {
                        send(exchange,404,"File not found"); return;
                    }
                    file = root.resolve(path.equals("/") ? "index.html" : path.substring(1));
                } catch (InvalidPathException invalid) {
                    send(exchange,404,"File not found"); return;
                }
                if (!file.equals(file.normalize()) || !file.startsWith(root) ||
                    !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || !file.toRealPath().equals(file)) {
                    send(exchange,404,"File not found"); return;
                }
                String mime;
                if (file.startsWith(portraits)) {
                    mime = Portraits.mimeType(file);
                    if (mime == null || !file.getParent().equals(portraits)) {
                        send(exchange,404,"File not found"); return;
                    }
                    exchange.getResponseHeaders().set("Cache-Control", "no-cache");
                    exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
                } else {
                    mime = file.toString().endsWith(".js") ? "text/javascript" : Files.probeContentType(file);
                }
                exchange.getResponseHeaders().set("Content-Type", Objects.toString(mime,"application/octet-stream"));
                try (var input = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
                    exchange.sendResponseHeaders(200, Files.size(file));
                    input.transferTo(exchange.getResponseBody());
                }
            }
        };
    }

    private static HttpServer bindLoopback(int port) throws IOException {
        if (port != 0) return HttpServer.create(new InetSocketAddress("127.0.0.1", port), 8);
        // Some Windows machines allocate browser-restricted ports such as
        // 6666 for port zero. Bind directly in the dynamic range instead.
        var random = java.util.concurrent.ThreadLocalRandom.current();
        for (int attempt = 0; ; attempt++) {
            try {
                return HttpServer.create(new InetSocketAddress("127.0.0.1", random.nextInt(49152, 65536)), 8);
            } catch (BindException busy) {
                if (attempt >= 31) throw busy;
            }
        }
    }

    private static void handleModel(HttpExchange exchange) throws IOException {
        try (exchange) {
            if (!"POST".equals(exchange.getRequestMethod())) { send(exchange, 405, "Use POST"); return; }
            if (exchange.getRequestURI().getPath().startsWith("/api/desktop/")) {
                DesktopFiles.handle(exchange);
                return;
            }
            var headers = exchange.getRequestHeaders();
            if (!"application/octet-stream".equals(headers.getFirst("Content-Type"))) {
                send(exchange, 415, "Expected binary model data"); return;
            }
            var origin = headers.getFirst("Origin");
            if (origin != null && !origin.equals("http://" + headers.getFirst("Host"))) {
                send(exchange, 403, "Unexpected origin"); return;
            }
            try {
                if (exchange.getRequestURI().getPath().startsWith("/api/physics/")) {
                    PhysicsService.handle(exchange);
                    return;
                }
                handleFile(exchange);
            } catch (ModelWorkspace.TooLarge failure) {
                send(exchange, 413, failure.getMessage());
            } catch (Exception | LinkageError failure) {
                System.err.println(failure);
                if (exchange.getResponseCode() == -1) {
                    var cause = failure instanceof UncheckedIOException ? failure.getCause() : failure;
                    send(exchange, 422, Objects.toString(cause.getMessage(), "请检查模型清单、引用的资源与文件格式"));
                }
            }
        }
    }

    private static void handleFile(HttpExchange exchange) throws Exception {
        try (var workspace = new ModelWorkspace()) {
            switch (exchange.getRequestURI().getPath()) {
                case "/api/normalize" -> normalize(exchange, workspace);
                case "/api/audio" -> {
                    var file = workspace.receive(exchange.getRequestBody(), "audio-input.ysm");
                    Path container = switch (ModelFormat.detect(file)) {
                        case MXC -> file;
                        case YSM_V3 -> new LegacyModelImporter().stage(file, workspace.root).stagedContainer();
                        case YSM_V1, YSM_V2 -> ModelExport.compileRawBundle(file, workspace.root).stagedContainer();
                    };
                    new PreviewAudio(container).send(exchange);
                }
                case "/api/audio/source" -> {
                    var compiled = ModelExport.compileDirectory(readSource(exchange, workspace), workspace.root);
                    new PreviewAudio(compiled.stagedContainer()).send(exchange);
                }
                case "/api/normalize/source" -> {
                    var directory = readSource(exchange, workspace);
                    var compiled = ModelExport.compileDirectory(directory, workspace.root);
                    sendBundle(exchange, mxc(compiled.stagedContainer()));
                }
                case "/api/export/check" -> sendJson(exchange, 200, ModelExport.inspect(readSource(exchange, workspace)));
                case "/api/export/mxc" -> export(exchange, workspace, ModelFormat.MXC);
                case "/api/export/ysm-v1" -> export(exchange, workspace, ModelFormat.YSM_V1);
                case "/api/export/ysm-v2" -> export(exchange, workspace, ModelFormat.YSM_V2);
                case "/api/export/ysm-v3" -> export(exchange, workspace, ModelFormat.YSM_V3);
                default -> send(exchange, 404, "未知的模型操作");
            }
        }
    }

    private static void normalize(HttpExchange exchange, ModelWorkspace workspace) throws Exception {
        var file = workspace.receive(exchange.getRequestBody(), "input.ysm");
        var format = ModelFormat.detect(file);
        var bundle = switch (format) {
            case MXC -> mxc(file);
            case YSM_V3 -> LegacyInspection.preview(file);
            case YSM_V1, YSM_V2 -> mxc(ModelExport.compileRawBundle(file, workspace.root).stagedContainer(),
                PhysicsSource.fromArchive(file));
        };
        exchange.getResponseHeaders().set("X-YSM-Format", format.label);
        sendBundle(exchange, bundle);
    }

    private static void sendBundle(HttpExchange exchange, PreviewBundle bundle) throws IOException {
        sendJson(exchange, 200, bundle);
    }

    private static void sendJson(HttpExchange exchange, int status, Object body) throws IOException {
        var json = JSON.toJson(body).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, json.length);
        exchange.getResponseBody().write(json);
    }

    private static Path readSource(HttpExchange exchange, ModelWorkspace workspace) throws IOException {
        var upload = workspace.receive(exchange.getRequestBody(), "source.zip");
        return workspace.unpack(upload);
    }

    private static void export(HttpExchange exchange, ModelWorkspace workspace, ModelFormat format) throws Exception {
        var request = exchange.getRequestHeaders();
        boolean prepared = "1".equals(request.getFirst("X-YSM-Verify-Source"));
        boolean encoded = "1".equals(request.getFirst("X-YSM-Verify-Compiled"));
        var confirmation = request.getFirst("X-YSM-Accept-Loss");
        ModelExport.Result result;
        try {
            if (encoded) {
                if (prepared || confirmation != null) throw new IOException("导出回读参数冲突");
                var file = workspace.receive(exchange.getRequestBody(), format == ModelFormat.MXC ? "model.mxc" : "model.ysm");
                result = ModelExport.verifyCompiled(file, workspace.root, format);
                if (!result.modelId().equals(request.getFirst("X-YSM-Model-Id")))
                    throw new IOException("本机回读时模型标识不一致，已取消保存");
            } else if (prepared) {
                if (confirmation != null) throw new IOException("源文件包无需舍弃内容");
                var file = workspace.receive(exchange.getRequestBody(), "model.ysm");
                result = ModelExport.verifyPrepared(file, workspace.root, format);
            } else {
                result = ModelExport.write(readSource(exchange, workspace), workspace.root, format, confirmation);
            }
        } catch (ModelExport.ConfirmationRequired changed) {
            sendJson(exchange, 409, changed.report);
            return;
        }
        var headers = exchange.getResponseHeaders();
        headers.set("Content-Type", "application/octet-stream");
        headers.set("Cache-Control", "no-store");
        headers.set("Content-Disposition", "attachment; filename=\"" + result.file().getFileName() + "\"");
        headers.set("X-YSM-Format", format.label);
        headers.set("X-YSM-Warnings", Integer.toString(result.warnings()));
        headers.set("X-YSM-Preview", result.preview());
        headers.set("X-YSM-Model-Id", result.modelId());
        long length = Files.size(result.file());
        if (length > ModelWorkspace.LIMIT) throw new ModelWorkspace.TooLarge();
        if (exchange.getRequestHeaders().getFirst("X-YSM-Output") != null) {
            var written = DesktopFiles.save(exchange,result.file(),format);
            headers.remove("Content-Disposition");
            headers.set("Content-Type","application/json; charset=utf-8");
            byte[] body=JSON.toJson(Map.of("path",written.toString(),"name",written.getFileName().toString(),
                "size",length)).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200,body.length);
            exchange.getResponseBody().write(body);
            return;
        }
        if (prepared || encoded) {
            headers.remove("Content-Disposition");
            exchange.sendResponseHeaders(204, -1);
            return;
        }
        exchange.sendResponseHeaders(200, length);
        Files.copy(result.file(), exchange.getResponseBody());
    }

    private static PreviewBundle mxc(Path file) throws Exception {
        return mxc(file,null);
    }

    private static PreviewBundle mxc(Path file, PhysicsSource raw) throws Exception {
        var targets = new ArrayList<PreviewBundle.Target>();
        try (var channel = Files.newByteChannel(file)) {
            var view = new ModelFileView(channel);
            var source = new FileChunkDataSource(file);
            for (var target : view.getRenderTargets()) {
                var skins = new TreeMap<String,String>();
                for (var name : target.getTextureNames()) {
                    try (var image = target.textureSources(source,name).uv().open()) {
                        skins.put(name, PreviewBundle.png(image));
                    }
                }
                var physics = new PhysicsSource[1];
                var model = view.getFileView().readProtoBlob(() -> false, source, target.descriptor().blobId(), input -> {
                    boolean player = "player".equals(target.id());
                    physics[0] = player && raw != null ? raw : PhysicsSource.fromModel(input, player);
                    return com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto.parseFrom(input);
                });
                if (physics[0] != null && physics[0].compiled() != null && !model.geoModels().containsKey("main"))
                    physics[0] = new PhysicsSource(null, null, null, null, "物理配置读取失败 · 缺少 main 几何");
                targets.add(PreviewBundle.target(target.id(), target.descriptor().settings().forceCulling(),
                    skins, model, physics[0], target.descriptor().kind().name(), target.descriptor().match()));
            }
            var info = view.getManifest().info();
            var strings = view.getManifest().commonAssets().stringsBlobId();
            var functions = strings > 0 ? PreviewBundle.functions(view.getFileView().readProtoBlob(
                () -> false, source, strings, com.elfmcys.ysm.proto.mixel.asset.strings.StringDataProto::parseFrom))
                : java.util.Map.<String,Object>of();
            return new PreviewBundle(1, info.hasMetadata() ? info.metadataUnsafe().name() : "",
                info.settings().previewAnimation().orElse(""), info.settings().defaultTexture().orElse(""), targets, null,
                info.hasMetadata() ? info.metadataUnsafe().authors().stream().map(a -> a.name()).toList() : java.util.List.of(),
                PreviewBundle.catalog(view.getManifest(), item -> view.getFileView().readImageBlob(() -> false,source,item)),
                functions, info.properties().originVer(), PreviewWheel.read(info.settings()),view.getCommon().sounds().size());
        }
    }

    private static void send(HttpExchange exchange,int status,String message) throws IOException {
        var bytes = message.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type","text/plain; charset=utf-8");
        exchange.sendResponseHeaders(status,bytes.length);
        exchange.getResponseBody().write(bytes);
    }
}

