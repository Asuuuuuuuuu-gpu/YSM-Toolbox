package io.github.asu.ysmtoolbox;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Base64;
import java.util.Queue;

/** Host-side tests for the actual DocumentSave receiver and its serial I/O queue. */
public final class DocumentSaveTest extends Activity {
    private static final int CHUNK = 96 * 1024;
    private static final byte[] DATA = new byte[CHUNK + 11];
    static {
        DATA[0] = 'P'; DATA[1] = 'K'; DATA[2] = 3; DATA[3] = 4;
        Arrays.fill(DATA, 4, DATA.length, (byte) 77);
    }
    private final Queue<Runnable> io = new ArrayDeque<>(), ui = new ArrayDeque<>();
    private final DocumentSave receiver = new DocumentSave(this, io::add);
    private final WebView web = new WebView();
    private int id, launches;
    private Output output;

    private static final class Output extends OutputStream {
        int opens, closes;
        boolean failWrite, failClose;
        final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        @Override public void write(int value) throws IOException {
            if (failWrite) throw new IOException("provider write");
            bytes.write(value);
        }
        @Override public void close() throws IOException {
            closes++;
            if (failClose) throw new IOException("provider close");
        }
    }
    @Override public ContentResolver getContentResolver() {
        return new ContentResolver() {
            @Override public OutputStream openOutputStream(Uri uri, String mode) {
                assert "w".equals(mode) && "test.provider".equals(uri.getAuthority());
                assert output.opens == 0 : "Re-opened a user document";
                output.opens++;
                return output;
            }
        };
    }
    @Override public void startActivityForResult(Intent request, int code) {
        assert code == DocumentSave.REQUEST && Intent.ACTION_CREATE_DOCUMENT.equals(request.action);
        assert "application/zip".equals(request.mime);
        launches++;
    }
    @Override public void runOnUiThread(Runnable job) { ui.add(job); }
    private void drain() {
        while (!io.isEmpty()) io.remove().run();
        while (!ui.isEmpty()) ui.remove().run();
    }
    private void send(String body) { web.local.send(id + ":" + body); }
    private void expect(String state) {
        drain();
        assert web.local.replies.size() == 1 : web.local.replies;
        String actual = web.local.replies.remove();
        assert actual.equals(id + ":" + state) : actual;
    }
    private void pick() {
        output = new Output();
        id++;
        send("create:" + DATA.length + ":录制.zip");
        assert launches == id && web.local.replies.isEmpty();
    }
    private void ready() {
        pick();
        receiver.selected(RESULT_OK, new Intent("result").setData(Uri.parse("content://test.provider/" + id)));
        expect("ready");
    }
    private void part(int from, int to) {
        send("write:" + Base64.getEncoder().encodeToString(Arrays.copyOfRange(DATA, from, to)));
    }
    private void first() {
        ready();
        part(0, CHUNK);
        expect("next");
        assert output.opens == 1 && output.bytes.size() == CHUNK && output.closes == 0;
    }
    private void closedOnce() { assert output.opens == 1 && output.closes == 1; }
    private void runCases() {
        receiver.attach(web, "https://appassets.androidplatform.net/");
        pick();
        receiver.selected(0, null);
        expect("cancel");
        assert output.opens == 0;
        pick();
        receiver.selected(RESULT_OK, new Intent("bad").setData(Uri.parse("file:///unexpected")));
        expect("error");
        assert output.opens == 0;

        // Cancellation before the first queued write must not open the URI.
        ready();
        part(0, CHUNK);
        send("cancel");
        expect("incomplete");
        assert output.opens == 0;
        for (String malformed : new String[]{"!invalid!", "AA==", Base64.getEncoder().encodeToString(new byte[CHUNK])}) {
            ready();
            send("write:" + malformed);
            expect("incomplete");
            assert output.opens == 0;
        }
        first();
        part(CHUNK, DATA.length);
        send("cancel");
        expect("incomplete");
        closedOnce();
        assert Arrays.equals(output.bytes.toByteArray(), Arrays.copyOf(DATA, CHUNK));

        // A completion already enqueued on the UI thread cannot publish
        // another reply for the cancelled transfer.
        ready();
        part(0, CHUNK);
        io.remove().run();
        send("cancel");
        expect("incomplete");
        closedOnce();
        first();
        output.failWrite = true;
        part(CHUNK, DATA.length);
        expect("incomplete");
        closedOnce();
        assert output.bytes.size() == CHUNK;
        first();
        output.failClose = true;
        part(CHUNK, DATA.length);
        expect("incomplete");
        closedOnce();

        first();
        part(CHUNK, DATA.length);
        expect("done");
        closedOnce();
        assert Arrays.equals(output.bytes.toByteArray(), DATA);
        first();
        receiver.detach();
        drain();
        closedOnce();
        assert web.local.replies.isEmpty();
        System.out.println("DocumentSave host receiver passed " + launches + " picker sessions");
    }
    public static void main(String[] args) { new DocumentSaveTest().runCases(); }
}
