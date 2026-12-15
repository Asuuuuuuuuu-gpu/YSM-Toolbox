package io.github.asu.ysmtoolbox;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

/** Offline WebGL viewer. The only external input is a user-selected document. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int PICK_ZIP = 14;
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
                if (pending != null) pending.onReceiveValue(null);
                pending = callback;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/zip").putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/zip","application/x-zip-compressed"});
                try {
                    startActivityForResult(pick, PICK_ZIP);
                } catch (android.content.ActivityNotFoundException missing) {
                    pending = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "找不到系统文件选择器", Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        web.loadUrl(ORIGIN + "index.html");
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_ZIP || pending == null) return;
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        callback.onReceiveValue(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
    }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() {
        if (pending != null) pending.onReceiveValue(null);
        web.destroy();
        super.onDestroy();
    }
}
