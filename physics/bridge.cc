// The application owns a session under the Java registry lock. Native handles
// never cross the HTTP boundary. All solver data is admitted by the YSM parser.
#include <jni.h>
#include <physics/physics.h>
#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <string>

namespace ysm::lib::physics_bridge {
ysm::physics::AssetDesc DecodeCompiledSpec(std::span<const uint8_t>, size_t);
}

namespace {
using namespace ysm::physics;
struct Session {
    size_t bodies;
    std::shared_ptr<PhysicsAsset> asset;
    PhysicsWorld world;
    std::vector<float> input, output;

    explicit Session(AssetDesc desc)
        : bodies(desc.bodies.size()), asset(std::make_shared<PhysicsAsset>(std::move(desc))),
          world(asset), input(asset->BoneCount() * kBoneAttributeFloats),
          output(asset->DynamicBoneIndices().size() * kBoneDeltaFloats) {}
};

void failure(JNIEnv* env, const char* message) {
    if (!env->ExceptionCheck()) env->ThrowNew(env->FindClass("java/io/IOException"), message);
}
}

extern "C" JNIEXPORT jlong JNICALL Java_vibeview_core_JoltWorld_create(
        JNIEnv* env, jclass, jbyteArray bytes, jintArray indices) {
    try {
        InitializePhysics();
        std::vector<uint8_t> payload(env->GetArrayLength(bytes));
        env->GetByteArrayRegion(bytes, 0, static_cast<jsize>(payload.size()), reinterpret_cast<jbyte*>(payload.data()));
        if (env->ExceptionCheck()) return 0;
        const auto count = env->GetArrayLength(indices);
        auto desc = ysm::lib::physics_bridge::DecodeCompiledSpec(payload, count);
        auto session = std::make_unique<Session>(std::move(desc));
        const auto slots = session->asset->DynamicBoneIndices();
        if (slots.size() != count) throw std::invalid_argument("Dynamic bone count mismatch");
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
        if (env->GetArrayLength(packet) != s.input.size() + 5 ||
            env->GetArrayLength(output) != s.output.size() + (debug ? 11 * s.bodies : 0))
            throw std::invalid_argument("Unexpected physics frame size");
        float header[5];
        env->GetFloatArrayRegion(packet, 0, 5, header);
        env->GetFloatArrayRegion(packet, 5, static_cast<jsize>(s.input.size()), s.input.data());
        if (env->ExceptionCheck()) return -1;
        EntityRootTransform root;
        root.position = {header[1],header[2],header[3]};
        const auto action = header[0] == 0 ? SampleAction::kReset : SampleAction::kAdvance;
        const auto result = s.world.Process(action, root, header[0], s.input, s.output);
        if (result == StepResult::kInvalidInput) {
            auto diagnostic = s.world.LastInvalidInput();
            return (static_cast<int>(diagnostic.reason) << 20) | (diagnostic.bone_index + 1);
        }
        if (result != StepResult::kOk && result != StepResult::kReset)
            throw std::runtime_error("Jolt solver failed");
        if (!s.output.empty()) env->SetFloatArrayRegion(output, 0, static_cast<jsize>(s.output.size()), s.output.data());
        if (debug) {
            auto snapshot = s.world.ReadDebugSnapshot();
            std::vector<float> shapes;
            shapes.reserve(11 * s.bodies);
            for (const auto& b : snapshot.bodies) {
                const auto type = b.disable_reason == BodyDisableReason::kNone ? static_cast<int>(b.shape_type) : 0;
                shapes.push_back(static_cast<float>(b.mode == BodyMode::kBone ? type : -type));
                shapes.insert(shapes.end(), b.shape_params.begin(), b.shape_params.end());
                shapes.insert(shapes.end(), b.position.begin(), b.position.end());
                shapes.insert(shapes.end(), b.rotation.begin(), b.rotation.end());
            }
            if (!shapes.empty()) env->SetFloatArrayRegion(output, static_cast<jsize>(s.output.size()),
                static_cast<jsize>(shapes.size()), shapes.data());
        }
        return 0;
    } catch (const std::exception& e) { failure(env, e.what()); }
    catch (...) { failure(env, "Jolt simulation failed"); }
    return -1;
}

extern "C" JNIEXPORT void JNICALL Java_vibeview_core_JoltWorld_destroy(JNIEnv*, jclass, jlong handle) {
    delete reinterpret_cast<Session*>(handle);
}
