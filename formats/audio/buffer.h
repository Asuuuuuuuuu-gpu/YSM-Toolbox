#pragma once
// Only the span aliases and the byte limit are used by the upstream Ogg codec.
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <span>
#include <utility>
namespace ysm {
using Byte = uint8_t;
using BufferView = std::span<Byte>;
using BufferViewR = std::span<const Byte>;
inline bool Cmp(BufferViewR a, BufferViewR b) noexcept {
    return std::equal(a.begin(), a.end(), b.begin(), b.end());
}
constexpr size_t operator""_MB(unsigned long long n) { return size_t(n) << 20; }
}
