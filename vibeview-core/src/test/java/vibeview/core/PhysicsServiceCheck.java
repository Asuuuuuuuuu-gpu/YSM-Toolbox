package vibeview.core;

import com.elfmcys.ysm.format.parser.PhysicsCompiler;
import com.google.gson.Gson;
import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpContext;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpPrincipal;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.concurrent.TimeUnit;

/** In-memory transport allows failing the open reply deterministically. */
final class PhysicsServiceCheck {
    private static final Gson JSON = new Gson();

    static void check(Path library, PhysicsCompiler.Request request) throws Exception {
        PhysicsService.configure(library);
        var payload = JSON.toJson(request).getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < 9; i++) {
            try {
                var aborted = new Exchange("open", payload);
                aborted.cancelled = true;
                PhysicsService.handle(aborted);
                throw new AssertionError("Cancelled open unexpectedly succeeded");
            } catch (IOException expected) {
                if (!"test client disconnected".equals(expected.getMessage())) throw expected;
            }
        }
        var active = new ArrayList<String>();
        try {
            for (int i = 0; i < 8; i++) {
                var result = submit("open", payload, 200);
                active.add(JSON.fromJson(result.text(), JoltWorld.Info.class).id());
            }
            try {
                submit("open", payload, 200);
                throw new AssertionError("No limit on simultaneous worlds");
            } catch (IOException expected) {
                if (!expected.getMessage().contains("同时运行")) throw expected;
            }
            var id = active.get(0);
            var packet = ByteBuffer.allocate((5 + request.bones().size() * 14) * 4).order(ByteOrder.LITTLE_ENDIAN);
            var f = packet.asFloatBuffer();
            for (int i = 0; i < request.bones().size(); i++)
                for (int k = 0; k < 3; k++) f.put(5 + 14 * i + 6 + k, 1);
            submit("step/" + id, packet.array(), 200);
            f.put(0, 1f / 60).put(1, .15f);
            submit("step/" + id, packet.array(), 200);
            f.put(11, -1);
            var error = submit("step/" + id, packet.array(), 422);
            if (!"1".equals(error.response.getFirst("X-YSM-Physics-Recoverable")) || !error.text().contains("head"))
                throw new AssertionError("Missing recoverable diagnostic " + error.text());
            f.put(11, 1).put(1, -.15f);
            var recovered = submit("step/" + id, packet.array(), 200);
            var values = ByteBuffer.wrap(recovered.body.toByteArray()).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
            if (values.remaining() != 7) throw new AssertionError("Unexpected sample size");
            for (int i = 0; i < 7; i++) if (values.get(i) != (i == 6 ? 1 : 0))
                throw new AssertionError("Recovery carried invalid history");
            submit("close/" + id, new byte[0], 204);
            submit("step/" + id, packet.array(), 410);
            var replacement = submit("open", payload, 200);
            var fresh = JSON.fromJson(replacement.text(), JoltWorld.Info.class).id();
            active.add(fresh);
            PhysicsService.expire(System.nanoTime());
            submit("step/" + fresh, packet.array(), 200);
            PhysicsService.expire(System.nanoTime() + TimeUnit.SECONDS.toNanos(121));
            submit("step/" + fresh, packet.array(), 410);
            active.add(JSON.fromJson(submit("open", payload, 200).text(), JoltWorld.Info.class).id());
        } finally {
            for (String id : active) submit("close/" + id, new byte[0], 204);
        }
        System.out.println("Physics service: cancelled open, max 8 worlds, recoverable 422, expiry, close and reuse passed");
    }

    private static Exchange submit(String path, byte[] bytes, int expected) throws IOException {
        var exchange = new Exchange(path, bytes);
        PhysicsService.handle(exchange);
        if (exchange.status != expected) throw new AssertionError("HTTP " + exchange.status + " at " + path);
        return exchange;
    }

    private static final class Exchange extends HttpExchange {
        private final Headers response = new Headers();
        private final ByteArrayOutputStream body = new ByteArrayOutputStream();
        private final URI uri;
        private final InputStream request;
        private boolean cancelled;
        private int status = -1;

        Exchange(String path, byte[] input) {
            uri = URI.create("/api/physics/" + path);
            request = new ByteArrayInputStream(input);
        }

        String text() { return body.toString(StandardCharsets.UTF_8); }
        @Override public void sendResponseHeaders(int code, long length) throws IOException {
            if (cancelled) throw new IOException("test client disconnected");
            status = code;
        }
        @Override public Headers getResponseHeaders() { return response; }
        @Override public InputStream getRequestBody() { return request; }
        @Override public OutputStream getResponseBody() { return body; }
        @Override public URI getRequestURI() { return uri; }
        @Override public int getResponseCode() { return status; }
        @Override public String getRequestMethod() { return "POST"; }
        @Override public Headers getRequestHeaders() { return new Headers(); }
        @Override public void close() {}
        @Override public HttpContext getHttpContext() { throw new UnsupportedOperationException(); }
        @Override public InetSocketAddress getRemoteAddress() { throw new UnsupportedOperationException(); }
        @Override public InetSocketAddress getLocalAddress() { throw new UnsupportedOperationException(); }
        @Override public String getProtocol() { throw new UnsupportedOperationException(); }
        @Override public Object getAttribute(String name) { throw new UnsupportedOperationException(); }
        @Override public void setAttribute(String name, Object value) { throw new UnsupportedOperationException(); }
        @Override public void setStreams(InputStream in, OutputStream out) { throw new UnsupportedOperationException(); }
        @Override public HttpPrincipal getPrincipal() { throw new UnsupportedOperationException(); }
    }
}
