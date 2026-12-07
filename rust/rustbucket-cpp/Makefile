CXX ?= g++
CXXFLAGS ?= -O2 -std=c++20
NDK ?= $(ANDROID_HOME)/ndk/27.2.12479018/toolchains/llvm/prebuilt/linux-x86_64/bin

.PHONY: host android clean

host: rustbucket-cpp

rustbucket-cpp: main.cpp
	$(CXX) $(CXXFLAGS) -o $@ $<

android:
	$(NDK)/aarch64-linux-android24-clang++ $(CXXFLAGS) -static-libstdc++ -o rustbucket-cpp-arm64 main.cpp
	$(NDK)/armv7a-linux-androideabi24-clang++ $(CXXFLAGS) -static-libstdc++ -o rustbucket-cpp-armv7 main.cpp
	$(NDK)/x86_64-linux-android24-clang++ $(CXXFLAGS) -static-libstdc++ -o rustbucket-cpp-x86_64 main.cpp
	$(NDK)/llvm-strip -s rustbucket-cpp-arm64 rustbucket-cpp-armv7 rustbucket-cpp-x86_64

clean:
	rm -f rustbucket-cpp rustbucket-cpp-arm64 rustbucket-cpp-armv7 rustbucket-cpp-x86_64
