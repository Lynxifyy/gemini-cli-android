cmake_minimum_required(VERSION 3.22.1)
project(gemini_node)

add_library(gemini_node SHARED src/main/cpp/node_bridge.cpp)

target_include_directories(gemini_node PRIVATE ${CMAKE_SOURCE_DIR}/libnode/include/node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES
  IMPORTED_LOCATION ${CMAKE_SOURCE_DIR}/libnode/bin/${ANDROID_ABI}/libnode.so)

find_library(log-lib log)

target_link_libraries(gemini_node libnode ${log-lib})
