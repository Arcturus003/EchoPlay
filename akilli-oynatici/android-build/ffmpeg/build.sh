#!/bin/sh
# Builds ffmpeg + ffprobe for Android arm64 (API 29) and copies them to /out as
# libffmpeg.so / libffprobe.so, so the APK ships them in jniLibs and Android
# extracts them to an executable directory. LGPL only: no --enable-gpl, no nonfree.
set -eu

API=29
TC=$NDK/toolchains/llvm/prebuilt/linux-x86_64

# chromaprint (LGPL 2.1, bundled kissfft) for the opening-skip audio fingerprint: static, C++ STL linked in
CP=/opt/chromaprint
cd /src/chromaprint-1.5.1
cmake -B build -DCMAKE_TOOLCHAIN_FILE=$NDK/build/cmake/android.toolchain.cmake \
    -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-$API -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DFFT_LIB=kissfft \
    -DBUILD_TOOLS=OFF -DBUILD_TESTS=OFF -DCMAKE_INSTALL_PREFIX=$CP \
    -DKISSFFT_SOURCE_DIR=/src/chromaprint-1.5.1/src/3rdparty/kissfft   # the NDK toolchain confines find_path to its sysroot
cmake --build build -j"$(nproc)"
cmake --install build

cd /src/ffmpeg-8.0.1

./configure \
    --target-os=android --arch=aarch64 --cpu=armv8-a --enable-cross-compile \
    --cc=$TC/bin/aarch64-linux-android$API-clang \
    --cxx=$TC/bin/aarch64-linux-android$API-clang++ \
    --nm=$TC/bin/llvm-nm --ar=$TC/bin/llvm-ar --ranlib=$TC/bin/llvm-ranlib \
    --strip=$TC/bin/llvm-strip --sysroot=$TC/sysroot \
    --enable-static --disable-shared \
    --disable-doc --disable-debug --disable-autodetect --enable-network \
    --disable-everything --disable-ffplay \
    --enable-ffmpeg --enable-ffprobe --enable-pthreads --enable-zlib \
    --enable-jni --enable-mediacodec \
    --enable-chromaprint --extra-cflags=-I$CP/include --extra-ldflags="-L$CP/lib -Wl,-z,max-page-size=16384" --extra-libs="-lc++_static -lc++abi -lm" \
    --enable-decoder=h264,hevc,av1,vp9,aac,ac3,eac3,dca,truehd,mlp,mp3,opus,vorbis,flac,ass,ssa,subrip,webvtt,movtext,mjpeg,png,pcm_s16le,pcm_s24le,pcm_f32le,mpeg4,mpeg2video,mp2 \
    --enable-encoder=aac,png,mjpeg,webvtt,ass,ssa,pcm_s16le,h264_mediacodec \
    --enable-demuxer=matroska,mov,aac,mp3,flac,ogg,wav,ac3,eac3,dts,truehd,srt,webvtt,ass,avi,mpegts,flv \
    --enable-muxer=chromaprint,mp4,ipod,mov,webvtt,ass,image2,null,wav,pcm_s16le \
    --enable-parser=h264,hevc,av1,vp9,aac,ac3,dca,mpegaudio,opus,vorbis,flac,mlp,mjpeg,png,mpeg4video,mpegvideo \
    --enable-bsf=h264_metadata,h264_mp4toannexb,hevc_mp4toannexb,aac_adtstoasc,extract_extradata,vp9_superframe,vp9_superframe_split,null \
    --enable-protocol=file,pipe,http,tcp \
    --enable-filter=aresample,arnndn,atrim,adelay,asetpts,highpass,lowpass,scale,select,showinfo,showwavespic,aformat,anull,format,null,trim,setpts

# -Wl,-z,max-page-size=16384 above: newer phones map memory in 16 KB pages and refuse a program aligned to 4 KB
make -j"$(nproc)"
$TC/bin/llvm-strip ffmpeg ffprobe
mkdir -p /out
cp ffmpeg /out/libffmpeg.so
cp ffprobe /out/libffprobe.so
file /out/libffmpeg.so /out/libffprobe.so
ls -la /out
