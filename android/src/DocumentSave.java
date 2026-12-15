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
        final boolean zip;
        Uri destination;
        boolean busy;
        // Only the serialized I/O executor may access these fields.
        long remaining;
        OutputStream stream;
        Transfer(String id, boolean zip, long size) {
            this.id = id;
            this.zip = zip;
            remaining = size;
        }
        void close() {
            if (stream != null) {
                try { stream.close(); } catch (IOException ignored) { }
                stream = null;
            }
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
            if (size < 1 || size > 256L * 1024 * 1024 + (zip ? 65536 : 0) ||
                name.length() > 200 || !name.matches("[^\\\\/:*?\"<>|\\p{Cntrl}]+\\.(ysm|mxc|zip)")) {
                reply(id,"error"); return;
            }
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType(zip ? "application/zip" : "application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE, name).putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            try {
                active = new Transfer(id, zip, size);
                choosing = true;
                host.startActivityForResult(intent, REQUEST);
            } catch (RuntimeException denied) {
                choosing = false; discard(); reply(id,"error");
            }
            return;
        }
        Transfer transfer = active;
        if (transfer == null || !id.equals(transfer.id)) return;
        if ("cancel".equals(parts[1])) { discard(); return; }
        if (!"write".equals(parts[1]) || parts.length != 3 || transfer.destination == null || transfer.busy) {
            discard(); reply(id,"error"); return;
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
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            if (bytes.length != Math.min(CHUNK,t.remaining)) throw new IOException("Invalid block");
            if (t.stream == null) {
                boolean valid = t.zip ? bytes.length >= 4 && bytes[0]=='P' && bytes[1]=='K' && bytes[2]==3 && bytes[3]==4 :
                    bytes.length >= 24 && bytes[0]=='Y' && bytes[1]=='S' && bytes[2]=='G' && bytes[3]=='P' &&
                    bytes[4]==0 && bytes[5]==0 && bytes[6]==0 && (bytes[7]==1 || bytes[7]==2);
                if (!valid) throw new IOException("Invalid output");
                t.stream = host.getContentResolver().openOutputStream(t.destination,"w");
                if (t.stream == null) throw new IOException("Missing stream");
            }
            t.stream.write(bytes);
            t.remaining -= bytes.length;
            if (t.remaining == 0) { t.stream.close(); t.stream = null; }
            complete(t, t.remaining == 0 ? "done" : "next");
        } catch (IOException | RuntimeException failure) {
            t.close();
            complete(t,"error");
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
