cmake_minimum_required(VERSION 3.21)
project(toolbox_sound LANGUAGES C CXX)
if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "This adapter is only for Emscripten")
endif()
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(BUILD_SHARED_LIBS OFF)
set(BUILD_TESTING OFF)
set(OPUS_DISABLE_INTRINSICS ON CACHE BOOL "" FORCE)
set(OPUS_BUILD_TESTING OFF CACHE BOOL "" FORCE)
set(ABSL_ENABLE_INSTALL OFF CACHE BOOL "" FORCE)
set(ABSL_PROPAGATE_CXX_STD ON CACHE BOOL "" FORCE)
add_compile_options(-O2)
# Libraries use __FILE__ in diagnostics even when assertions are disabled.
# Keep diagnostic paths useful and independent of the checkout location.
get_filename_component(TOOLBOX_SOURCE "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
add_compile_options("-ffile-prefix-map=${TOOLBOX_SOURCE}=.")
add_compile_options($<$<COMPILE_LANGUAGE:CXX>:-fexceptions>)

add_subdirectory("${CACHE_ROOT}/ogg" ogg EXCLUDE_FROM_ALL)
add_subdirectory("${CACHE_ROOT}/opus" opus EXCLUDE_FROM_ALL)
add_subdirectory("${CACHE_ROOT}/abseil" abseil EXCLUDE_FROM_ALL)

set(vorbis "${CACHE_ROOT}/vorbis")
file(GLOB sources "${vorbis}/lib/*.c")
list(FILTER sources EXCLUDE REGEX "/(barkmel|psytune|tone|vorbisenc|vorbisfile)\\.c$")
add_library(vorbis_core STATIC ${sources})
target_include_directories(vorbis_core PUBLIC "${vorbis}/include" PRIVATE "${vorbis}/lib")
target_link_libraries(vorbis_core PUBLIC Ogg::ogg)
set(speex "${CACHE_ROOT}/speexdsp")
add_library(resample STATIC "${speex}/libspeexdsp/resample.c")
target_compile_definitions(resample PUBLIC OUTSIDE_SPEEX RANDOM_PREFIX=toolbox FLOATING_POINT)
target_include_directories(resample PUBLIC "${speex}/include" "${speex}/include/speex")

file(COPY "${CACHE_ROOT}/opus/include/" DESTINATION "${CMAKE_CURRENT_BINARY_DIR}/include/opus")
add_executable(sound
  adapter.cpp
  "${YSM}/buffer_managed.cc"
  "${YSM}/audio.cc" "${YSM}/mini_ogg.cc" "${YSM}/ogg_muxer.cc" "${YSM}/opus.cc")
target_include_directories(sound PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/include" "${YSM}" .)
target_link_libraries(sound PRIVATE opus vorbis_core resample absl::statusor absl::function_ref)
target_link_options(sound PRIVATE -O2 -fexceptions --no-entry
  -sSINGLE_FILE -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker -sFILESYSTEM=0
  -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=536870912 -sSTACK_SIZE=1048576
  -sABORTING_MALLOC=0 -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString)
set_target_properties(sound PROPERTIES SUFFIX ".mjs" RUNTIME_OUTPUT_DIRECTORY "${OUTPUT_DIR}")
