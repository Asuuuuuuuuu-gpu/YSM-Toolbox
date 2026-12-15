// The application owns a session under the Java registry lock. Native handles
// never cross the HTTP boundary. All solver data is admitted by the YSM parser.
#include <jni.h>
#include "session.h"

namespace {
using ysm::lib::physics_bridge::Session;
void failure(JNIEnv* env, const char* message) {
    if (!env->ExceptionCheck()) env->ThrowNew(env->FindClass("java/io/IOException"), message);
}
}

extern "C" JNIEXPORT jlong JNICALL Java_vibeview_core_JoltWorld_create(
        JNIEnv* env, jclass, jbyteArray bytes, jintArray indices) {
    try {
        std::vector<uint8_t> payload(env->GetArrayLength(bytes));
        env->GetByteArrayRegion(bytes, 0, static_cast<jsize>(payload.size()), reinterpret_cast<jbyte*>(payload.data()));
        if (env->ExceptionCheck()) return 0;
        const auto count = env->GetArrayLength(indices);
        auto session = Session::open(payload, count);
        const auto slots = session->asset->DynamicBoneIndices();
        std::vector<jint> order(slots.begin(), slots.end());
        if (count) env->SetIntArrayRegion(indices, 0, count, order.data());
        if (env->ExceptionCheck()) return 0;
        return reinterpret_cast<jlong>(session.release());
    } catch (const std::exception& e) { failure(env, e.what()); }
    catch (...) { failure(env, "Jolt initialization failed"); }
    return 0;
}

extern "C" JNIEXPORT jint JNICALL Java_vibeview_core_JoltWorld_run(
        JNIEnv* env, jclass, jlong handle, jfloatArray packet, jfloatArray output, jboolean debug) {
    try {
        auto& s = *reinterpret_cast<Session*>(handle);
        if (env->GetArrayLength(packet) != s.packet.size() ||
            env->GetArrayLength(output) != s.resultSize(debug))
            throw std::invalid_argument("Unexpected physics frame size");
        env->GetFloatArrayRegion(packet, 0, static_cast<jsize>(s.packet.size()), s.packet.data());
        if (env->ExceptionCheck()) return -1;
        if ((s.packet[4] != 0) != debug) throw std::invalid_argument("Physics debug flag mismatch");
        const int status = s.run();
        if (status == 0 && !s.output.empty())
            env->SetFloatArrayRegion(output, 0, static_cast<jsize>(s.output.size()), s.output.data());
        return status;
    } catch (const std::exception& e) { failure(env, e.what()); }
    catch (...) { failure(env, "Jolt simulation failed"); }
    return -1;
}

extern "C" JNIEXPORT void JNICALL Java_vibeview_core_JoltWorld_destroy(JNIEnv*, jclass, jlong handle) {
    delete reinterpret_cast<Session*>(handle);
}
