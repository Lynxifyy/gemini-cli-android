#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "node.h"

namespace {
constexpr const char* kTag = "GeminiNode";

int g_stdout_pipe[2] = {-1, -1};
int g_stderr_pipe[2] = {-1, -1};
pthread_t g_stdout_thread;
pthread_t g_stderr_thread;

void* pump_to_logcat(void* arg) {
  const int fd = *static_cast<int*>(arg);
  const int priority = fd == g_stdout_pipe[0] ? ANDROID_LOG_INFO : ANDROID_LOG_ERROR;
  char buffer[4096];
  while (true) {
    const ssize_t count = read(fd, buffer, sizeof(buffer) - 1);
    if (count <= 0) {
      break;
    }
    ssize_t end = count;
    while (end > 0 && (buffer[end - 1] == '\n' || buffer[end - 1] == '\r')) {
      --end;
    }
    buffer[end] = '\0';
    __android_log_write(priority, kTag, buffer);
  }
  return nullptr;
}

bool redirect_stdio() {
  setvbuf(stdout, nullptr, _IONBF, 0);
  setvbuf(stderr, nullptr, _IONBF, 0);

  if (pipe(g_stdout_pipe) != 0 || pipe(g_stderr_pipe) != 0) {
    return false;
  }
  dup2(g_stdout_pipe[1], STDOUT_FILENO);
  dup2(g_stderr_pipe[1], STDERR_FILENO);

  if (pthread_create(&g_stdout_thread, nullptr, pump_to_logcat, &g_stdout_pipe[0]) != 0) {
    return false;
  }
  pthread_detach(g_stdout_thread);
  if (pthread_create(&g_stderr_thread, nullptr, pump_to_logcat, &g_stderr_pipe[0]) != 0) {
    return false;
  }
  pthread_detach(g_stderr_thread);
  return true;
}

void notify_exit(JNIEnv* env, jint code) {
  jclass cls = env->FindClass("dev/geminicli/android/NodeRunner");
  if (cls == nullptr) {
    env->ExceptionClear();
    return;
  }
  jmethodID method = env->GetStaticMethodID(cls, "onNodeExit", "(I)V");
  if (method != nullptr) {
    env->CallStaticVoidMethod(cls, method, code);
  }
  if (env->ExceptionCheck()) {
    env->ExceptionClear();
  }
  env->DeleteLocalRef(cls);
}
}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_dev_geminicli_android_NodeRunner_startNode(JNIEnv* env, jclass /* clazz */,
                                                jobjectArray arguments) {
  if (arguments == nullptr) {
    return -1;
  }

  const jsize count = env->GetArrayLength(arguments);
  std::vector<std::string> storage;
  storage.reserve(static_cast<size_t>(count));

  size_t total = 0;
  for (jsize i = 0; i < count; ++i) {
    auto value = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
    if (value == nullptr) {
      storage.emplace_back();
      total += 1;
      continue;
    }
    const char* utf = env->GetStringUTFChars(value, nullptr);
    storage.emplace_back(utf == nullptr ? "" : utf);
    if (utf != nullptr) {
      env->ReleaseStringUTFChars(value, utf);
    }
    env->DeleteLocalRef(value);
    total += storage.back().size() + 1;
  }

  // libuv requires argv strings to live in one contiguous allocation.
  std::vector<char> buffer(total + 1, '\0');
  std::vector<char*> argv;
  argv.reserve(static_cast<size_t>(count) + 1);
  size_t offset = 0;
  for (const std::string& value : storage) {
    char* slot = buffer.data() + offset;
    std::memcpy(slot, value.c_str(), value.size());
    argv.push_back(slot);
    offset += value.size() + 1;
  }
  argv.push_back(nullptr);

  if (!redirect_stdio()) {
    __android_log_write(ANDROID_LOG_ERROR, kTag, "Could not redirect stdout/stderr");
  }

  __android_log_write(ANDROID_LOG_INFO, kTag, "Starting Node.js runtime");
  const int code = node::Start(static_cast<int>(argv.size() - 1), argv.data());
  __android_log_print(ANDROID_LOG_INFO, kTag, "Node.js runtime exited with %d", code);
  notify_exit(env, code);
  return code;
}
