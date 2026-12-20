package io.github.asu.ysmtoolbox;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Offline WebGL viewer. Input is limited to user-selected documents and trees. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int PICK_MODEL = 14;
    static final long MAX_FILE_BYTES = 256L * 1024 * 1024;
    private final ExecutorService fileChecks = Executors.newSingleThreadExecutor();
    private final DocumentSave exporter = new DocumentSave(this, fileChecks);
    private final DocumentTree folders = new DocumentTree(this, fileChecks);
    private WebView web;
    private ValueCallback<Uri[]> pending;
    private boolean pickingCover;
    private boolean pickingMany;
    // A document selection grants access to the file, never to its parent.
    // Keep URI hints in memory for the system picker and never send them to JS.
    private final java.util.Map<String,Uri> documentHints = new java.util.concurrent.ConcurrentHashMap<>();

    Uri documentHint(String name) {
        Uri hint = documentHints.get(name);
        return Uri.EMPTY.equals(hint) ? null : hint;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout frame = new FrameLayout(this);
        frame.setFitsSystemWindows(true);
        web = new WebView(this);
        frame.addView(web);
        setContentView(frame);
        web.setBackgroundColor(Color.rgb(241,242,244));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                exporter.detach();
                folders.detach();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if ((ORIGIN + "index.html").equals(url)) {
                    exporter.attach(view, ORIGIN);
                    folders.attach(view, ORIGIN);
                }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if ("GET".equals(request.getMethod()) && url.startsWith(ORIGIN)) {
                    String path = url.substring(ORIGIN.length());
                    if (path.equals("_device/scan") || path.equals("_device/read"))
                        return folders.request(path, request.getRequestHeaders());
                    if (path.equals("index.html") || path.matches("assets/[a-zA-Z0-9_-]+\\.(js|css|svg)")) {
                        String mime = path.endsWith(".js") ? "text/javascript" :
                            path.endsWith(".css") ? "text/css" : path.endsWith(".svg") ? "image/svg+xml" : "text/html";
                        try {
                            return new WebResourceResponse(mime, "utf-8", getAssets().open(path));
                        } catch (IOException ignored) { }
                    }
                }
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                // Do not replace a WebView callback while its picker or document query is active.
                if (pending != null || isFinishing() || isDestroyed()) {
                    callback.onReceiveValue(null);
                    return true;
                }
                pending = callback;
                pickingCover = java.util.Arrays.asList(params.getAcceptTypes()).contains("image/png");
                pickingMany = !pickingCover && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                // Most providers have no registered .ysm MIME type. Check the actual name below.
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(pickingCover ? "image/png" : "*/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, pickingMany);
                try {
                    startActivityForResult(pick, PICK_MODEL);
                } catch (ActivityNotFoundException missing) {
                    finishPick(null, "找不到系统文件选择器");
                } catch (SecurityException denied) {
                    finishPick(null, "无法打开系统文件选择器，请检查设备限制");
                }
                return true;
            }
        });
        web.loadUrl(ORIGIN + "index.html");
    }
    private boolean checkingBack;
    @Override public void onBackPressed() {
        if (checkingBack || isFinishing() || isDestroyed()) return;
        checkingBack = true;
        web.evaluateJavascript("!!document.querySelector('[data-unsaved-recording]')", value -> {
            if (isFinishing() || isDestroyed()) return;
            if (!"true".equals(value)) {
                checkingBack = false;
                super.onBackPressed();
                return;
            }
            new android.app.AlertDialog.Builder(this)
                .setMessage("录制尚未保存。放弃录制并退出工具箱？")
                .setNegativeButton("返回录制", null)
                .setPositiveButton("放弃并退出", (dialog, which) -> finish())
                .setOnDismissListener(dialog -> checkingBack = false).show();
        });
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == DocumentSave.REQUEST) {
            exporter.selected(result, data);
            return;
        }
        if (request == DocumentTree.REQUEST) {
            folders.selected(result, data);
            return;
        }
        if (request != PICK_MODEL || pending == null) return;
        if (result != RESULT_OK || data == null) {
            finishPick(null, null);
            return;
        }
        ClipData clip = data.getClipData();
        if (!pickingMany && clip != null && clip.getItemCount() > 1) {
            finishPick(null, "请一次选择一个模型");
            return;
        }
        final ArrayList<Uri> selected = new ArrayList<>();
        if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) selected.add(clip.getItemAt(i).getUri());
        if (selected.isEmpty()) selected.add(data.getData());
        final ValueCallback<Uri[]> target = pending;
        final boolean cover = pickingCover;
        fileChecks.execute(() -> {
            ArrayList<Uri> valid = new ArrayList<>();
            String lastError = null;
            for (Uri uri : selected) {
                String problem = checkDocument(uri, cover);
                if (problem == null) valid.add(uri);
                else lastError = problem;
            }
            final String notice = valid.isEmpty() ? lastError : lastError == null ? null :
                "已跳过 " + (selected.size() - valid.size()) + " 个文件 · " + lastError;
            runOnUiThread(() -> {
                if (pending == target) finishPick(valid.isEmpty() ? null : valid.toArray(new Uri[0]), notice);
            });
        });
    }

    private void finishPick(Uri[] uris, String problem) {
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        if (callback == null) return;
        if (problem != null) Toast.makeText(this, problem, Toast.LENGTH_LONG).show();
        callback.onReceiveValue(uris);
    }

    private String checkDocument(Uri uri, boolean cover) {
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null || uri.getAuthority().isEmpty())
            return "请从系统文件选择器打开本机文件";
        try {
            String name = null;
            long size = -1;
            String[] columns = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            try (Cursor cursor = getContentResolver().query(uri, columns, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int label = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int length = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (label >= 0 && !cursor.isNull(label)) name = cursor.getString(label);
                    if (length >= 0 && !cursor.isNull(length)) size = cursor.getLong(length);
                }
            }
            if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
            if (name == null || name.isEmpty()) return "无法获取文件名，请先将模型保存到本机";
            String lower = name.toLowerCase(Locale.ROOT);
            if (cover) {
                if (!lower.endsWith(".png")) return "请选择 PNG 封面";
            } else {
                if (!lower.endsWith(".zip") && !lower.endsWith(".7z") && !lower.endsWith(".ysm")
                    && !lower.endsWith(".mxc")) return "请选择 ZIP、7Z、YSM 或 MXC 模型文件";
            }
            if (size < 0) size = measureDocument(uri);
            if (cover && size > 16L * 1024 * 1024) return "封面超过 16 MiB";
            if (size == 0) return "所选模型文件为空";
            if (size > MAX_FILE_BYTES) return "模型文件超过 256 MiB，请缩小文件或分开导入";
            if (!cover && documentHints.size() < 512)
                documentHints.merge(name, uri, (a,b) -> a.equals(b) ? a : Uri.EMPTY);
            return null;
        } catch (IOException | RuntimeException failure) {
            return "无法读取所选文件，请先将模型保存到本机后重新选择";
        }
    }

    // A provider may omit SIZE. Bound the fallback read without buffering the entire file.
    long measureDocument(Uri uri) throws IOException {
        try (AssetFileDescriptor asset = getContentResolver().openAssetFileDescriptor(uri, "r")) {
            if (asset == null) throw new IOException("Missing document");
            long length = asset.getLength();
            if (length >= 0) return length;
            try (InputStream input = asset.createInputStream()) {
                byte[] buffer = new byte[32768];
                long count = 0;
                while (count <= MAX_FILE_BYTES) {
                    if (Thread.currentThread().isInterrupted()) throw new IOException("Cancelled");
                    int n = input.read(buffer, 0, (int) Math.min(buffer.length, MAX_FILE_BYTES - count + 1));
                    if (n < 0) return count;
                    if (n == 0) throw new IOException("No progress");
                    count += n;
                }
                return count;
            }
        }
    }

    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() {
        finishPick(null, null);
        exporter.detach();
        folders.detach();
        fileChecks.shutdown();
        web.destroy();
        super.onDestroy();
    }
}
