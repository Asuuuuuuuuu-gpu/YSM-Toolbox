#pragma once

#include <physics/physics.h>
#include <cmath>
#include <stdexcept>

namespace ysm::lib::physics_bridge {
physics::AssetDesc DecodeCompiledSpec(std::span<const uint8_t>, size_t);

// One world per session. The JVM registry or a dedicated Web Worker owns it.
// Only the two transport adapters know how the packet enters/leaves the solver.
struct Session {
    const size_t bodies, bones, initial, parameters;
    std::unique_ptr<const physics::PhysicsTemplate> pending;
    std::shared_ptr<const physics::PhysicsAsset> asset;
    std::unique_ptr<physics::PhysicsWorld> world;
    std::vector<float> packet, output;
    bool reset = true;
    double x = 0, y = 0, z = 0;

    explicit Session(physics::AssetDesc desc)
        : bodies(desc.bodies.size()), bones(desc.bones.size()), initial(desc.initial_slots.size()),
          parameters(desc.slots.size()), packet(5 + bones * physics::kBoneAttributeFloats + initial + parameters) {
        if (initial) pending = std::make_unique<physics::PhysicsTemplate>(std::move(desc));
        else {
            asset = std::make_shared<physics::PhysicsAsset>(std::move(desc));
            world = std::make_unique<physics::PhysicsWorld>(asset);
        }
        output.resize(resultSize(false));
    }

    std::span<const uint16_t> dynamic() const {
        return pending ? pending->DynamicBoneIndices() : asset->DynamicBoneIndices();
    }

    static std::unique_ptr<Session> open(std::span<const uint8_t> spec, size_t count) {
        physics::InitializePhysics();
        auto s = std::make_unique<Session>(DecodeCompiledSpec(spec, count));
        if (s->dynamic().size() != count)
            throw std::invalid_argument("Dynamic bone count mismatch");
        return s;
    }

    size_t resultSize(bool debug) const {
        return dynamic().size() * physics::kBoneDeltaFloats + (debug ? 11 * bodies : 0);
    }

    int run() {
        using namespace ysm::physics;
        const bool first = reset;
        reset = true;
        for (size_t i = 0; i < packet.size(); ++i)
            if (!std::isfinite(packet[i]))
                return (8 << 20) | (i < 5 ? 0 : static_cast<int>((i - 5) / kBoneAttributeFloats + 1));
        if (packet[0] < 0) return 9 << 20;
        const double dx = packet[1] - x, dy = packet[2] - y, dz = packet[3] - z;
        // Match PlayerPhysicsSession after seeks, missed ticks and teleports.
        const double dt = first || packet[0] >= .25f || dx*dx + dy*dy + dz*dz >= 256 ? 0 : packet[0];
        EntityRootTransform root;
        root.position = {packet[1], packet[2], packet[3]};
        const auto action = dt == 0 ? SampleAction::kReset : SampleAction::kAdvance;
        output.resize(resultSize(false));
        const auto attributes = std::span(packet).subspan(5, bones * kBoneAttributeFloats);
        const auto values = std::span(packet).last(parameters);
        if (pending) {
            const auto diagnostic = pending->ValidateInput(root, dt, attributes);
            if (diagnostic.reason != InvalidInputReason::kNone)
                return (static_cast<int>(diagnostic.reason) << 20) | (diagnostic.bone_index + 1);
            try {
                asset = pending->Resolve(std::span(packet).subspan(5 + attributes.size(), initial));
                world = std::make_unique<PhysicsWorld>(asset);
            } catch (const ConfigurationFailure&) {
                return 10 << 20;
            }
        }
        const auto result = world->Process(action, root, dt, attributes, output, values);
        if (result == StepResult::kInvalidInput) {
            const auto diagnostic = world->LastInvalidInput();
            return (static_cast<int>(diagnostic.reason) << 20) | (diagnostic.bone_index + 1);
        }
        if (result != StepResult::kOk && result != StepResult::kReset)
            throw std::runtime_error("Jolt solver failed");
        if (packet[4] != 0) {
            const auto snapshot = world->ReadDebugSnapshot();
            if (snapshot.bodies.size() != bodies) throw std::runtime_error("Unexpected debug frame size");
            output.reserve(resultSize(true));
            for (const auto& b : snapshot.bodies) {
                const auto type = b.disable_reason == BodyDisableReason::kNone ? static_cast<int>(b.shape_type) : 0;
                output.push_back(static_cast<float>(b.mode == BodyMode::kBone ? type : -type));
                output.insert(output.end(), b.shape_params.begin(), b.shape_params.end());
                output.insert(output.end(), b.position.begin(), b.position.end());
                output.insert(output.end(), b.rotation.begin(), b.rotation.end());
            }
        }
        for (float f : output)
            if (!std::isfinite(f)) throw std::runtime_error("Non-finite physics result");
        x = packet[1]; y = packet[2]; z = packet[3];
        pending.reset();
        reset = false;
        return 0;
    }
};
} // namespace ysm::lib::physics_bridge
