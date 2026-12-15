package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.google.gson.Gson;
import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

final class PhysicsService {
    private static final Gson JSON = new Gson();
    private static final HashMap<String,JoltWorld> worlds = new HashMap<>();
    private static Path library;
    private static boolean loaded;

    static void configure(Path path) {
        library = path;
        var cleanup = Executors.newSingleThreadScheduledExecutor(task -> {
            var thread = new Thread(task, "Jolt cleanup");
            thread.setDaemon(true);
            return thread;
        });
        cleanup.scheduleWithFixedDelay(() -> expire(System.nanoTime()), 30, 30, TimeUnit.SECONDS);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            synchronized (worlds) {
                worlds.values().forEach(JoltWorld::close);
                worlds.clear();
            }
        }));
    }

    static void expire(long now) {
        synchronized (worlds) {
            worlds.values().removeIf(w -> {
                if (now - w.lastUse < TimeUnit.MINUTES.toNanos(2)) return false;
                w.close();
                return true;
            });
        }
    }

    private static byte[] read(HttpExchange exchange, int limit) throws IOException {
        var bytes = exchange.getRequestBody().readNBytes(limit + 1);
        if (bytes.length > limit) throw new IOException("物理输入过大");
        return bytes;
    }

    private static void open(HttpExchange exchange) throws IOException {
        var request = JSON.fromJson(new String(read(exchange, 16 * 1024 * 1024), StandardCharsets.UTF_8),
            PhysicsCompiler.Request.class);
        var asset = PhysicsCompiler.compile(request);
        var id = UUID.randomUUID().toString();
        JoltWorld world;
        synchronized (worlds) {
            if (!loaded) {
                if (!Files.isRegularFile(library)) throw new IOException("未安装本机 Jolt 物理模块");
                System.load(library.toRealPath().toString());
                loaded = true;
            }
            if (worlds.size() >= 8) throw new IOException("同时运行的物理模型过多");
            world = new JoltWorld(id, asset);
            worlds.put(id, world);
        }
        // Until the response reaches the client there is no owner that can
        // POST /close. A cancelled tab must not consume a slot for two minutes.
        boolean delivered = false;
        try {
            send(exchange, 200, "application/json; charset=utf-8", JSON.toJson(world.info).getBytes(StandardCharsets.UTF_8));
            delivered = true;
        } finally {
            if (!delivered) close(id);
        }
    }

    private static void close(String id) {
        synchronized (worlds) {
            var world = worlds.remove(id);
            if (world != null) world.close();
        }
    }

    private static byte[] step(String id, byte[] input) throws IOException {
        synchronized (worlds) {
            var world = worlds.get(id);
            if (world == null) return null;
            try {
                return world.step(input);
            } catch (JoltWorld.InvalidFrame recoverable) {
                throw recoverable;
            } catch (IOException | RuntimeException | Error failure) {
                // A native failure may have changed the solver in place.
                close(id);
                throw failure;
            }
        }
    }

    static void handle(HttpExchange exchange) throws IOException {
        String operation = exchange.getRequestURI().getPath().substring("/api/physics/".length());
        if (operation.equals("open")) {
            open(exchange);
        } else if (operation.startsWith("close/")) {
            close(operation.substring(6));
            exchange.sendResponseHeaders(204, -1);
        } else if (operation.startsWith("step/")) {
            var input = read(exchange, (5 + 65536 * 14) * 4);
            try {
                var response = step(operation.substring(5), input);
                if (response == null) exchange.sendResponseHeaders(410, -1);
                else send(exchange, 200, "application/octet-stream", response);
            } catch (JoltWorld.InvalidFrame e) {
                exchange.getResponseHeaders().set("X-YSM-Physics-Recoverable", "1");
                send(exchange, 422, "text/plain; charset=utf-8", e.getMessage().getBytes(StandardCharsets.UTF_8));
            }
        } else throw new IOException("未知物理操作");
    }

    private static void send(HttpExchange exchange, int status, String type, byte[] response) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", type);
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, response.length);
        try (var output = exchange.getResponseBody()) {
            output.write(response);
        }
    }
}
