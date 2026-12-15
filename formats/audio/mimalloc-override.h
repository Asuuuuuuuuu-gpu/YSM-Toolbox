#pragma once
// BufferManaged uses malloc/realloc/free. WebAssembly uses Emscripten's allocator.
#include <cstdlib>
