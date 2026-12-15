// Thin memory boundary for YesSteveModel-Native's AudioNormalizer.
#include <emscripten.h>
#include <exception>
#include <string>
#include "codec/audio.h"

using namespace ysm;
using namespace ysm::codec;
namespace {
std::optional<NormalizedAudio> result;
std::string error;
std::size_t size_of(const NormalizedAudio& item) {
    std::size_t size = item.first_page.size();
    for (auto& chunk : item.chunks) size += chunk.size();
    return size;
}
}

extern "C" {
EMSCRIPTEN_KEEPALIVE int normalize(const Byte* data, std::size_t bytes, uint32_t serial) {
    result.reset();
    error.clear();
    try {
        const BufferViewR source{data, bytes};
        auto inspection = InspectAudio(source);
        if (!inspection.ok()) {
            error = std::string(inspection.status().message());
            return 0;
        }
        auto encode = [&](NormalizationRole role) {
            return NormalizeAudio(source, {role, serial}, [] { return false; });
        };
        bool vorbis = inspection->codec == AudioCodec::kVorbis;
        auto selected = encode(vorbis ? NormalizationRole::kTranscoded : NormalizationRole::kRetained);
        if (!selected.ok()) {
            error = std::string(selected.failure().status.message());
            return 0;
        }
        const auto& facts = selected.value().facts;
        if (!vorbis && facts.audio_packet_bytes * 384000ULL > facts.frames * 70000ULL) {
            auto smaller = encode(NormalizationRole::kTranscoded);
            if (smaller.ok() && size_of(smaller.value()) < size_of(selected.value()))
                selected = std::move(smaller);
        }
        result.emplace(std::move(selected).value());
        return int(result->chunks.size()) + 1;
    } catch (const std::exception& e) { error = e.what(); }
    catch (...) { error = "Audio normalization failed"; }
    return 0;
}
EMSCRIPTEN_KEEPALIVE const char* audio_error() { return error.c_str(); }
EMSCRIPTEN_KEEPALIVE int channels() { return result->facts.channels; }
EMSCRIPTEN_KEEPALIVE double frames() { return double(result->facts.frames); }
EMSCRIPTEN_KEEPALIVE const Byte* part(int i) {
    return i ? result->chunks[i - 1].data() : result->first_page.data();
}
EMSCRIPTEN_KEEPALIVE int part_size(int i) {
    return int(i ? result->chunks[i - 1].size() : result->first_page.size());
}
EMSCRIPTEN_KEEPALIVE void release_audio() { result.reset(); }
}
