import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.List;

/** Local build utility, never bundled in the APK. */
public final class SignApk {
    public static void main(String[] args) throws Exception {
        char[] password = System.getenv("YSM_APK_PASSWORD").toCharArray();
        var store = KeyStore.getInstance("PKCS12");
        try (var in = Files.newInputStream(Path.of(args[2]))) { store.load(in, password); }
        var key = (PrivateKey)store.getKey(args[3], password);
        var certificate = (X509Certificate)store.getCertificate(args[3]);
        certificate.checkValidity();
        var signer = new ApkSigner.SignerConfig.Builder(args[3], key, List.of(certificate)).build();
        var output = new File(args[1]);
        new ApkSigner.Builder(List.of(signer)).setInputApk(new File(args[0])).setOutputApk(output)
            .setMinSdkVersion(28).setV1SigningEnabled(false).setV2SigningEnabled(true)
            .setV3SigningEnabled(true).setV4SigningEnabled(false).build().sign();
        var result = new ApkVerifier.Builder(output).build().verify();
        if (!result.isVerified() || !result.isVerifiedUsingV3Scheme() ||
            !result.getSignerCertificates().equals(List.of(certificate))) {
            throw new IllegalStateException("APK verification failed " + result.getAllErrors());
        }
        System.out.println("APK verified, signer " + certificate.getSubjectX500Principal());
    }
}
