package io.github.asu.ysmtoolbox;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import org.json.JSONObject;

/** Session-scoped SAF trees. Only the host sees content URIs. Directory listings
 * use the same [relative name, byte length, mtime] records as DesktopFiles. */
final class DocumentTree {
    static final int REQUEST = 16;
    private static final String[] COLUMNS = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
        Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED};
    private final MainActivity host;
    private final Executor io;
    private final Map<String, Grant> grants = new ConcurrentHashMap<>();
    private WebMessagePort port;
    private WebMessagePort chooser;

    DocumentTree(MainActivity host, Executor io) { this.host = host; this.io = io; }

    void attach(WebView web, String origin) {
        if (port != null) return;
        WebMessagePort[] pair = web.createWebMessageChannel();
        WebMessagePort current = port = pair[0];
        current.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                if (current != port || host.isDestroyed()) return;
                String command = message.getData();
                if ("choose".equals(command) || command != null && command.startsWith("choose-at:")) {
                    if (chooser != null) { error("请先完成当前目录选择"); return; }
                    chooser = current;
                    try {
                        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                            .putExtra(Intent.EXTRA_LOCAL_ONLY, true).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        if (command.startsWith("choose-at:")) {
                            Uri hint = host.documentHint(command.substring(10));
                            if (hint != null) pick.putExtra(DocumentsContract.EXTRA_INITIAL_URI, hint);
                        }
                        host.startActivityForResult(pick, REQUEST);
                    } catch (RuntimeException ex) {
                        chooser = null;
                        error("无法打开系统目录选择器");
                    }
                } else if (command != null && command.startsWith("reveal:")) {
                    String[] parts = command.split(":", 3);
                    if (parts.length == 3) reveal(parts[1], parts[2]);
                } else if (command != null && command.startsWith("release:")) {
                    Grant grant = grants.remove(command.substring(8));
                    if (grant != null) grant.closed = true;
                }
            }
        });
        web.postWebMessage(new WebMessage("ysm-folder-v1", new WebMessagePort[]{pair[1]}), Uri.parse(origin));
    }

    void detach() {
        if (port != null) { port.close(); port = null; }
        for (Grant grant : grants.values()) grant.closed = true;
        grants.clear();
    }

    private void error(String text) {
        port.postMessage(new WebMessage("{\"error\":" + JSONObject.quote(text) + "}"));
    }

    private void reveal(String token, String path) {
        Grant grant = grants.get(token);
        String id = grant == null || grant.closed ? null : grant.folders.get(path);
        if (id == null) {
            Toast.makeText(host, "目录已变更，请刷新列表", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            Uri folder = DocumentsContract.buildDocumentUriUsingTree(grant.tree, id);
            host.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(folder, Document.MIME_TYPE_DIR)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (RuntimeException unavailable) {
            Toast.makeText(host, "当前文件管理器无法打开此目录 · " + path, Toast.LENGTH_LONG).show();
        }
    }

    void selected(int result, Intent data) {
        WebMessagePort pending = chooser;
        if (pending == null || pending != port) { chooser = null; return; }
        if (result != Activity.RESULT_OK || data == null) {
            chooser = null;
            port.postMessage(new WebMessage("{\"cancel\":true}"));
            return;
        }
        Uri tree = data.getData();
        if (tree == null || !"content".equals(tree.getScheme()) || !DocumentsContract.isTreeUri(tree)) {
            chooser = null;
            error("请选择本机文件夹");
            return;
        }
        io.execute(() -> {
            try {
                Grant grant = new Grant(tree);
                Uri root = DocumentsContract.buildDocumentUriUsingTree(tree, grant.root);
                String title;
                try (Cursor row = host.getContentResolver().query(root, COLUMNS, null, null, null)) {
                    if (row == null || !row.moveToFirst() || !Document.MIME_TYPE_DIR.equals(row.getString(2)))
                        throw new IOException("Missing folder");
                    String name = row.getString(1);
                    title = validName(name) ? name : "模型库";
                }
                host.runOnUiThread(() -> {
                    chooser = null;
                    if (pending != port) return;
                    String id = UUID.randomUUID().toString().replace("-", "");
                    grants.put(id, grant);
                    pending.postMessage(new WebMessage("{\"id\":\"" + id + "\",\"name\":" + JSONObject.quote(title) + "}"));
                });
            } catch (IOException | RuntimeException e) {
                host.runOnUiThread(() -> {
                    chooser = null;
                    if (pending == port) error("无法读取所选文件夹，请重新选择");
                });
            }
        });
    }

    // WebView invokes this off the UI thread. A page can only read indexed files
    // from its own live grant, never a URI or document ID supplied by JavaScript.
    WebResourceResponse request(String route, Map<String,String> headers) {
        String id = header(headers, "X-YSM-Grant");
        Grant grant = grants.get(id);
        if (grant == null || grant.closed) return failure("文件夹授权已失效，请重新选择");
        String path = Uri.decode(header(headers, "X-YSM-Path"));
        try {
            if (route.equals("_device/scan")) return response(200, "text/plain", bytes(grant.scan(path)));
            return response(200, "application/octet-stream", grant.read(path, header(headers, "X-YSM-Stamp")));
        } catch (SecurityException denied) {
            return failure("读取权限已失效，请重新选择文件夹");
        } catch (IOException | RuntimeException problem) {
            return failure("无法读取目录或文件，请刷新列表或重新选择文件夹");
        }
    }

    private static String header(Map<String,String> headers, String key) {
        for (Map.Entry<String,String> e : headers.entrySet()) if (key.equalsIgnoreCase(e.getKey())) return e.getValue();
        return "";
    }
    private static InputStream bytes(String text) {
        return new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8));
    }
    private static WebResourceResponse failure(String message) { return response(409, "text/plain", bytes(message)); }
    private static WebResourceResponse response(int code, String type, InputStream stream) {
        return new WebResourceResponse(type, type.equals("text/plain") ? "utf-8" : null,
            code, code == 200 ? "OK" : "Conflict", Collections.singletonMap("Cache-Control", "no-store"), stream);
    }
    private static boolean validName(String name) {
        return name != null && !name.isEmpty() && !name.equals(".") && !name.equals("..")
            && name.indexOf('/') < 0 && name.indexOf('\\') < 0 && name.indexOf('\0') < 0;
    }

    private static final class Item {
        final String id, name;
        Item(String id, String name) { this.id = id; this.name = name; }
    }
    private final class Grant {
        final ContentResolver resolver = host.getContentResolver();
        final Uri tree;
        final String root;
        final Map<String,String> index = new HashMap<>();
        final Map<String,String> folders = new ConcurrentHashMap<>();
        volatile boolean closed;

        Grant(Uri tree) { this.tree = tree; this.root = DocumentsContract.getTreeDocumentId(tree); }
        private long length(Cursor row, Uri uri) throws IOException {
            long reported = row.isNull(3) ? -1 : row.getLong(3);
            return reported >= 0 ? reported : host.measureDocument(uri);
        }
        private long modified(Cursor row) { return row.isNull(4) ? 0 : Math.max(0, row.getLong(4)); }

        synchronized String scan(String scope) throws IOException {
            ArrayDeque<Item> todo = new ArrayDeque<>();
            HashSet<String> visited = new HashSet<>();
            HashMap<String,String> next = new HashMap<>();
            HashMap<String,String> directories = new HashMap<>();
            directories.put("",root);
            StringBuilder out = new StringBuilder();
            todo.add(new Item(root, ""));
            int items = 0;
            while (!todo.isEmpty()) {
                Item dir = todo.removeLast();
                if (!visited.add(dir.id)) continue;
                Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, dir.id);
                try (Cursor rows = resolver.query(children, COLUMNS, null, null, null)) {
                    if (rows == null) throw new IOException("Missing directory");
                    while (rows.moveToNext()) {
                        if (closed || ++items > 50000 || out.length() > 8 * 1024 * 1024)
                            throw new IOException("Directory scan interrupted or too large");
                        String id = rows.getString(0), name = rows.getString(1);
                        if (!validName(name) || id == null || name.equals(".git") || name.equals("node_modules")) {
                            out.append("{}\n"); continue;
                        }
                        String path = dir.name + name;
                        if (!scope.isEmpty() && !scope.equals(path) && !scope.startsWith(path + "/")
                                && !path.startsWith(scope + "/")) continue;
                        if (path.length() > 4096) { out.append("{}\n"); continue; }
                        if (Document.MIME_TYPE_DIR.equals(rows.getString(2))) {
                            directories.put(path,id);
                            todo.add(new Item(id, path + "/"));
                            continue;
                        }
                        long size;
                        try { size = length(rows, DocumentsContract.buildDocumentUriUsingTree(tree, id)); }
                        catch (IOException | RuntimeException ex) { out.append("{}\n"); continue; }
                        if (size > MainActivity.MAX_FILE_BYTES || next.containsKey(path)) { out.append("{}\n"); continue; }
                        next.put(path, id);
                        out.append('[').append(JSONObject.quote(path)).append(',').append(size)
                            .append(',').append(modified(rows)).append("]\n");
                    }
                }
            }
            if (scope.isEmpty()) index.clear();
            else index.keySet().removeIf(path -> path.equals(scope) || path.startsWith(scope + "/"));
            index.putAll(next);
            if (scope.isEmpty()) folders.clear();
            else folders.keySet().removeIf(path -> path.equals(scope) || path.startsWith(scope + "/"));
            folders.putAll(directories);
            return out.toString();
        }

        InputStream read(String path, String stamp) throws IOException {
            String id;
            synchronized (this) { id = index.get(path); }
            if (id == null || closed) throw new IOException("Missing selection");
            Uri uri = DocumentsContract.buildDocumentUriUsingTree(tree, id);
            long size;
            try (Cursor row = resolver.query(uri, COLUMNS, null, null, null)) {
                if (row == null || !row.moveToFirst() || !id.equals(row.getString(0))
                        || !path.substring(path.lastIndexOf('/') + 1).equals(row.getString(1))) throw new IOException("Changed");
                size = length(row, uri);
                if (size > MainActivity.MAX_FILE_BYTES || !stamp.equals(size + "-" + modified(row))) throw new IOException("Changed");
            }
            InputStream stream = resolver.openInputStream(uri);
            if (stream == null) throw new IOException("No stream");
            final long expected = size;
            return new FilterInputStream(stream) {
                private long left = expected;
                @Override public int read(byte[] buf, int off, int len) throws IOException {
                    if (closed) throw new IOException("Closed");
                    int n = super.read(buf, off, (int)Math.min(len, left + 1));
                    if (n > left) throw new IOException("Changed");
                    if (n > 0) left -= n;
                    return n;
                }
                @Override public int read() throws IOException {
                    if (closed) throw new IOException("Closed");
                    int n = super.read();
                    if (n >= 0 && left-- == 0) throw new IOException("Changed");
                    return n;
                }
            };
        }
    }
}
