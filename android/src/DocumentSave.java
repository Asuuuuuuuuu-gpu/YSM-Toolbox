package io.github.asu.ysmtoolbox;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.Executor;

/** A single user-picked output document. No paths, file reads or network access. */
final class DocumentSave {
    static final int REQUEST = 15;
    private static final int CHUNK = 96 * 1024;
    private final Activity host;
    private final Executor io;
    private WebMessagePort port;
    private Transfer active;
    private boolean choosing;

    private static final class Transfer {
        final String id;
        final String mime;
        Uri destination;
        boolean busy;
        volatile boolean cancelled;
        // Only the serialized I/O executor may access these fields.
        long remaining;
        OutputStream stream;
        Transfer(String id, String mime, long size) {
            this.id = id;
            this.mime = mime;
            remaining = size;
        }
        void finish() throws IOException {
            OutputStream output = stream;
            stream = null;
            if (output != null) output.close();
        }
        void close() {
            try { finish(); } catch (IOException | RuntimeException ignored) { }
        }
    }

    DocumentSave(Activity host, Executor io) { this.host = host; this.io = io; }

    void attach(WebView web, String origin) {
        if (port != null) return;
        WebMessagePort[] pair = web.createWebMessageChannel();
        port = pair[0];
        WebMessagePort current = port;
        current.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                // A WebView implementation may provide a new wrapper for sender.
                if (current == port && !host.isDestroyed()) receive(message);
            }
        });
        web.postWebMessage(new WebMessage("ysm-save-v1", new WebMessagePort[]{pair[1]}), Uri.parse(origin));
    }

    void detach() {
        if (port != null) { port.close(); port = null; }
        discard();
    }

    private void discard() {
        if (active != null) {
            // A pending write may be waiting behind another job. Invalidate
            // it before queueing cleanup so it cannot open the URI later.
            active.cancelled = true;
            io.execute(active::close);
            active = null;
        }
    }

    private void reply(String id, String state) {
        if (port != null) port.postMessage(new WebMessage(id + ":" + state));
    }

    private void receive(WebMessage message) {
        String raw = message.getData();
        if (raw == null || raw.length() > 4 * CHUNK / 3 + 64) return;
        String[] parts = raw.split(":", 4);
        if (parts.length < 2 || !parts[0].matches("[0-9]{1,12}")) return;
        String id = parts[0];
        if ("create".equals(parts[1]) && parts.length == 4) {
            if (active != null || choosing || !parts[2].matches("[0-9]{1,9}")) {
                reply(id,"error"); return;
            }
            String name = parts[3];
            long size = Long.parseLong(parts[2]);
            boolean zip = name.endsWith(".zip");
            String mime = zip ? "application/zip" : name.endsWith(".gif") ? "image/gif" :
                name.endsWith(".mp4") ? "video/mp4" : name.endsWith(".webm") ? "video/webm" :
                name.endsWith(".png") ? "image/png" : "application/octet-stream";
            if (size < 1 || size > 256L * 1024 * 1024 + (zip ? 65536 : 0) ||
                name.length() > 200 || !name.matches("[^\\\\/:*?\"<>|\\p{Cntrl}]+\\.(ysm|mxc|zip|gif|png|mp4|webm)")) {
                reply(id,"error"); return;
            }
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType(mime)
                .putExtra(Intent.EXTRA_TITLE, name).putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            try {
                active = new Transfer(id, mime, size);
                choosing = true;
                host.startActivityForResult(intent, REQUEST);
            } catch (RuntimeException denied) {
                choosing = false; discard(); reply(id,"error");
            }
            return;
        }
        Transfer transfer = active;
        if (transfer == null || !id.equals(transfer.id)) return;
        if ("cancel".equals(parts[1])) {
            discard();
            reply(id, transfer.destination == null ? "cancel" : "incomplete");
            return;
        }
        if (!"write".equals(parts[1]) || parts.length != 3 || transfer.destination == null || transfer.busy) {
            discard(); reply(id, transfer.destination == null ? "error" : "incomplete"); return;
        }
        transfer.busy = true;
        io.execute(() -> write(transfer, parts[2]));
    }

    void selected(int result, Intent data) {
        if (!choosing) return;
        choosing = false;
        if (active == null) return;
        String id = active.id;
        if (result != Activity.RESULT_OK) { discard(); reply(id,"cancel"); return; }
        Uri uri = data == null ? null : data.getData();
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null ||
                uri.getAuthority().isEmpty()) { discard(); reply(id,"error"); return; }
        active.destination = uri;
        reply(id,"ready");
    }

    private void write(Transfer t, String encoded) {
        try {
            if (t.cancelled) return;
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            if (bytes.length != Math.min(CHUNK,t.remaining)) throw new IOException("Invalid block");
            if (t.stream == null) {
                boolean valid = "video/webm".equals(t.mime) ?
                    bytes.length >= 16 && bytes[0]==0x1a && bytes[1]==0x45 && bytes[2]==(byte)0xdf && bytes[3]==(byte)0xa3 :
                    "video/mp4".equals(t.mime) ?
                    bytes.length >= 16 && bytes[4]=='f' && bytes[5]=='t' && bytes[6]=='y' && bytes[7]=='p' :
                    "image/png".equals(t.mime) ?
                    bytes.length >= 33 && bytes[0]==(byte)0x89 && bytes[1]=='P' && bytes[2]=='N' && bytes[3]=='G' &&
                    bytes[4]==13 && bytes[5]==10 && bytes[6]==26 && bytes[7]==10 &&
                    bytes[8]==0 && bytes[9]==0 && bytes[10]==0 && bytes[11]==13 &&
                    bytes[12]=='I' && bytes[13]=='H' && bytes[14]=='D' && bytes[15]=='R' :
                    "image/gif".equals(t.mime) ?
                    bytes.length >= 13 && bytes[0]=='G' && bytes[1]=='I' && bytes[2]=='F' &&
                    bytes[3]=='8' && bytes[4]=='9' && bytes[5]=='a' :
                    "application/zip".equals(t.mime) ? bytes.length >= 4 && bytes[0]=='P' && bytes[1]=='K' && bytes[2]==3 && bytes[3]==4 :
                    bytes.length >= 24 && bytes[0]=='Y' && bytes[1]=='S' && bytes[2]=='G' && bytes[3]=='P' &&
                    bytes[4]==0 && bytes[5]==0 && bytes[6]==0 && (bytes[7]==1 || bytes[7]==2);
                if (!valid) throw new IOException("Invalid output");
                if (t.cancelled) return;
                t.stream = host.getContentResolver().openOutputStream(t.destination,"w");
                if (t.stream == null) throw new IOException("Missing stream");
            }
            if (t.cancelled) return;
            t.stream.write(bytes);
            t.remaining -= bytes.length;
            if (t.remaining == 0) t.finish();
            complete(t, t.remaining == 0 ? "done" : "next");
        } catch (IOException | RuntimeException failure) {
            // A document provider can return an existing document. Never
            // delete it or reopen it to truncate on failure or cancellation.
            t.close();
            complete(t,"incomplete");
        }
    }

    private void complete(Transfer transfer, String state) {
        host.runOnUiThread(() -> {
            if (active != transfer) return;
            transfer.busy = false;
            if (!"next".equals(state)) active = null;
            reply(transfer.id,state);
        });
    }
}
