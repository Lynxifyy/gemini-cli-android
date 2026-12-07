#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
NDK=${NDK:-${ANDROID_HOME:-/workspace/tools/android-sdk}/ndk/27.2.12479018/toolchains/llvm/prebuilt/linux-x86_64/bin}
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$NDK/aarch64-linux-android24-clang"
export CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_LINKER="$NDK/armv7a-linux-androideabi24-clang"
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$NDK/x86_64-linux-android24-clang"
cargo build --manifest-path "$ROOT/rust/rustbucket/Cargo.toml" --release --target aarch64-linux-android
cargo build --manifest-path "$ROOT/rust/rustbucket/Cargo.toml" --release --target armv7-linux-androideabi
cargo build --manifest-path "$ROOT/rust/rustbucket/Cargo.toml" --release --target x86_64-linux-android
cp "$ROOT/rust/rustbucket/target/aarch64-linux-android/release/rustbucket" "$ROOT/android/app/src/main/assets/tools/arm64-v8a/rustbucket"
cp "$ROOT/rust/rustbucket/target/armv7-linux-androideabi/release/rustbucket" "$ROOT/android/app/src/main/assets/tools/armeabi-v7a/rustbucket"
cp "$ROOT/rust/rustbucket/target/x86_64-linux-android/release/rustbucket" "$ROOT/android/app/src/main/assets/tools/x86_64/rustbucket"
NDK="$NDK" make -C "$ROOT/rust/rustbucket-cpp" android
cp "$ROOT/rust/rustbucket-cpp/rustbucket-cpp-arm64" "$ROOT/android/app/src/main/assets/tools/arm64-v8a/rustbucket-cpp"
cp "$ROOT/rust/rustbucket-cpp/rustbucket-cpp-armv7" "$ROOT/android/app/src/main/assets/tools/armeabi-v7a/rustbucket-cpp"
cp "$ROOT/rust/rustbucket-cpp/rustbucket-cpp-x86_64" "$ROOT/android/app/src/main/assets/tools/x86_64/rustbucket-cpp"
chmod 755 "$ROOT"/android/app/src/main/assets/tools/*/rustbucket "$ROOT"/android/app/src/main/assets/tools/*/rustbucket-cpp
