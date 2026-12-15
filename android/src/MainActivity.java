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
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Offline WebGL viewer. The only external input is a user-selected document. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int PICK_MODEL = 14;
    private static final long MAX_FILE_BYTES = 256L * 1024 * 1024;
    private final ExecutorService fileChecks = Executors.newSingleThreadExecutor();
    private WebView web;
    private ValueCallback<Uri[]> pending;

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
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if ("GET".equals(request.getMethod()) && url.startsWith(ORIGIN)) {
                    String path = url.substring(ORIGIN.length());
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
                // Most providers have no registered .ysm MIME type. Check the actual name below.
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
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
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_MODEL || pending == null) return;
        if (result != RESULT_OK || data == null) {
            finishPick(null, null);
            return;
        }
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 1) {
            finishPick(null, "请一次选择一个模型");
            return;
        }
        Uri uri = data.getData();
        if (uri == null && clip != null && clip.getItemCount() == 1) uri = clip.getItemAt(0).getUri();
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null || uri.getAuthority().isEmpty()) {
            finishPick(null, "请从系统文件选择器打开本机的 ZIP 或 YSM 文件");
            return;
        }
        final Uri selected = uri;
        final ValueCallback<Uri[]> target = pending;
        fileChecks.execute(() -> {
            final String problem = checkDocument(selected);
            runOnUiThread(() -> {
                if (pending == target) finishPick(problem == null ? selected : null, problem);
            });
        });
    }

    private void finishPick(Uri uri, String problem) {
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        if (callback == null) return;
        if (problem != null) Toast.makeText(this, problem, Toast.LENGTH_LONG).show();
        callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }

    private String checkDocument(Uri uri) {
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
            if (lower.endsWith(".mxc")) return "Android 版暂不支持 MXC，请使用 Windows 完整版";
            if (!lower.endsWith(".zip") && !lower.endsWith(".ysm")) return "请选择 ZIP 或 YSM 模型文件";
            if (size < 0) size = measureDocument(uri);
            if (size == 0) return "所选模型文件为空";
            if (size > MAX_FILE_BYTES) return "模型文件超过 256 MiB，请使用 Windows 完整版";
            return null;
        } catch (IOException | RuntimeException failure) {
            return "无法读取所选文件，请先将模型保存到本机后重新选择";
        }
    }

    // A provider may omit SIZE. Bound the fallback read without buffering the entire file.
    private long measureDocument(Uri uri) throws IOException {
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
        fileChecks.shutdownNow();
        web.destroy();
        super.onDestroy();
    }
}
