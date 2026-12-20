// Exercise the production Java receiver on a host JDK. Minimal Android API
// stand-ins expose the message channel and an in-memory provider to the test.
// These classes live outside src and are never included by android/build.mjs.
import {writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {jdk,mkdir,options,run,temp} from '../tools/project.mjs';

const java=jdk(options(['java-home'])['java-home']);
const work=temp('android','传输测试-'),classes=mkdir(join(work,'classes'));
const api={
    'app.Activity':`public abstract class Activity {
        public static final int RESULT_OK=-1;
        public boolean isDestroyed(){return false;}
        public abstract void startActivityForResult(android.content.Intent request,int id);
        public abstract void runOnUiThread(Runnable action);
        public abstract android.content.ContentResolver getContentResolver();
    }`,
    'content.Intent':`public class Intent {
        public static final String ACTION_CREATE_DOCUMENT="create", CATEGORY_OPENABLE="open",
            EXTRA_TITLE="title", EXTRA_LOCAL_ONLY="local";
        public String action,mime;
        private android.net.Uri data;
        public Intent(String action){this.action=action;}
        public Intent addCategory(String category){return this;}
        public Intent putExtra(String key,Object value){return this;}
        public Intent setType(String type){mime=type;return this;}
        public Intent setData(android.net.Uri value){data=value;return this;}
        public android.net.Uri getData(){return data;}
    }`,
    'content.ContentResolver':`public abstract class ContentResolver {
        public abstract java.io.OutputStream openOutputStream(android.net.Uri uri,String mode)
            throws java.io.FileNotFoundException;
    }`,
    'net.Uri':`public class Uri {
        private java.net.URI value;
        public static Uri parse(String s){Uri uri=new Uri();uri.value=java.net.URI.create(s);return uri;}
        public String getScheme(){return value.getScheme();}
        public String getAuthority(){return value.getAuthority();}
    }`,
    'util.Base64':`public class Base64 {
        public static final int NO_WRAP=2;
        public static byte[] decode(String data,int flags){return java.util.Base64.getDecoder().decode(data);}
    }`,
    'webkit.WebMessage':`public class WebMessage {
        private final String data;
        public WebMessage(String value,WebMessagePort... ports){data=value;}
        public String getData(){return data;}
    }`,
    'webkit.WebMessagePort':`public class WebMessagePort {
        public static abstract class WebMessageCallback {
            public abstract void onMessage(WebMessagePort port, WebMessage data);
        }
        private WebMessageCallback callback;
        public final java.util.Queue<String> replies=new java.util.ArrayDeque<>();
        public void setWebMessageCallback(WebMessageCallback value){callback=value;}
        public void send(String raw){callback.onMessage(this,new WebMessage(raw));}
        public void postMessage(WebMessage message){replies.add(message.getData());}
        public void close(){callback=null;}
    }`,
    'webkit.WebView':`public class WebView {
        public final WebMessagePort local=new WebMessagePort();
        public WebMessagePort[] createWebMessageChannel(){return new WebMessagePort[]{local,new WebMessagePort()};}
        public void postWebMessage(WebMessage message,android.net.Uri origin){}
    }`
};
const stubs=[];
for(const [name,body] of Object.entries(api)){
    const file=join(work,'android',name.replaceAll('.','/')+'.java');
    mkdir(dirname(file));
    writeFileSync(file,'package android.'+name.split('.')[0]+';\n'+body);
    stubs.push(file);
}
run(java.bin('javac'),['--release','8','-encoding','UTF-8','-d',classes,...stubs,
    join(import.meta.dirname,'src/DocumentSave.java'),join(import.meta.dirname,'test/DocumentSaveTest.java')]);
run(java.bin('java'),['-ea','-cp',classes,'io.github.asu.ysmtoolbox.DocumentSaveTest']);
console.log('Java WebMessage 与内存文档提供方模拟通过',work);
