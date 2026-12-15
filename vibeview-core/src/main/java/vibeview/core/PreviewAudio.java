package vibeview.core;

import com.elfmcys.ysm.buffer.BufferType;
import com.elfmcys.ysm.format.schema.file.FileChunkDataSource;
import com.elfmcys.ysm.format.schema.model.ModelFileView;
import com.elfmcys.ysm.format.schema.model.views.SoundMedia;
import com.elfmcys.ysm.model.domain.Hash256;
import com.google.gson.Gson;
import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.Channels;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

/** Opt-in playback, separate from card previews. Stream each Opus representation
 * once, even when the model gives the same media multiple names. */
final class PreviewAudio {
    private record Track(SoundMedia media, List<String> names) {}
    private final List<Track> tracks;
    private final FileChunkDataSource source;

    PreviewAudio(Path container) throws IOException {
        source = new FileChunkDataSource(container);
        var unique = new LinkedHashMap<Hash256, Track>();
        long size = 0;
        try (var channel = Files.newByteChannel(container)) {
            var view = new ModelFileView(channel);
            for (var media : view.getCommon().sounds().values()) {
                var track = unique.get(media.mediaIdentity());
                if (track == null) {
                    size += media.firstPage().remaining();
                    for (var chunk : media.chunkInfos()) size += chunk.size();
                    if (size > ModelWorkspace.LIMIT) throw new ModelWorkspace.TooLarge();
                    track = new Track(media, new ArrayList<>());
                    unique.put(media.mediaIdentity(), track);
                }
                track.names.add(media.name());
            }
        }
        tracks = List.copyOf(unique.values());
    }

    void send(HttpExchange exchange) throws IOException {
        var boundary = "ysm-" + UUID.randomUUID();
        var headers = exchange.getResponseHeaders();
        headers.set("Content-Type", "multipart/form-data; boundary=" + boundary);
        headers.set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(200, 0);
        write(exchange.getResponseBody(), boundary);
    }

    void write(OutputStream out, String boundary) throws IOException {
        // Names are JSON data. Only generated numeric IDs enter the part headers.
        var index = new Gson().toJson(tracks.stream().map(Track::names).toList());
        out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"index\"\r\n\r\n" + index)
            .getBytes(StandardCharsets.UTF_8));
        var channel = Channels.newChannel(out);
        for (int i = 0; i < tracks.size(); i++) {
            var media = tracks.get(i).media;
            out.write(("\r\n--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + i
                + "\"; filename=\"" + i + ".ogg\"\r\nContent-Type: audio/ogg\r\n\r\n")
                .getBytes(StandardCharsets.US_ASCII));
            var page = media.firstPage();
            while (page.hasRemaining()) channel.write(page);
            for (var chunk : media.chunkInfos()) {
                var payload = source.readPayload(() -> false, chunk, BufferType.ARRAY);
                ByteBuffer bytes = payload.nio();
                while (bytes.hasRemaining()) channel.write(bytes);
            }
        }
        out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.US_ASCII));
    }
}
