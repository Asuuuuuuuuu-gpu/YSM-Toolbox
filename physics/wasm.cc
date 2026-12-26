#include <emscripten/emscripten.h>
#include <string>
#include "session.h"

namespace {
using ysm::lib::physics_bridge::Session;
// A worker owns exactly one module and is terminated when the view closes.
std::unique_ptr<Session> session;
std::string error;
template<class F> int checked(F action) {
    try { return action(); }
    catch (const std::exception& e) { error = e.what(); }
    catch (...) { error = "Jolt simulation failed"; }
    return -1;
}
}

extern "C" {
EMSCRIPTEN_KEEPALIVE const char* last_error() { return error.c_str(); }

EMSCRIPTEN_KEEPALIVE int open_world(const uint8_t* spec, size_t length, size_t bones, size_t dynamic, size_t bodies) {
    return checked([&] {
        auto next = Session::open({spec, length}, dynamic);
        if (next->bones != bones || next->bodies != bodies)
            throw std::invalid_argument("Physics asset size mismatch");
        session = std::move(next);
        return 0;
    });
}
EMSCRIPTEN_KEEPALIVE const uint16_t* bone_indices() { return session->dynamic().data(); }
EMSCRIPTEN_KEEPALIVE size_t frame_size() { return session->packet.size(); }
EMSCRIPTEN_KEEPALIVE float* frame_input() { return session->packet.data(); }
EMSCRIPTEN_KEEPALIVE int step_world() { return checked([] { return session->run(); }); }
EMSCRIPTEN_KEEPALIVE const float* frame_output() { return session->output.data(); }
}
