#!/bin/sh
# Builds ffmpeg + ffprobe for Android arm64 (API 29) and copies them to /out as
# libffmpeg.so / libffprobe.so, so the APK ships them in jniLibs and Android
# extracts them to an executable directory. LGPL only: no --enable-gpl, no nonfree.
set -eu

API=29
TC=$NDK/toolchains/llvm/prebuilt/linux-x86_64
cd /src/ffmpeg-8.0.1

./configure \
    --target-os=android --arch=aarch64 --cpu=armv8-a --enable-cross-compile \
    --cc=$TC/bin/aarch64-linux-android$API-clang \
    --cxx=$TC/bin/aarch64-linux-android$API-clang++ \
    --nm=$TC/bin/llvm-nm --ar=$TC/bin/llvm-ar --ranlib=$TC/bin/llvm-ranlib \
    --strip=$TC/bin/llvm-strip --sysroot=$TC/sysroot \
    --enable-static --disable-shared \
    --disable-doc --disable-debug --disable-autodetect --disable-network \
    --disable-everything --disable-ffplay \
    --enable-ffmpeg --enable-ffprobe --enable-pthreads --enable-zlib \
    --enable-jni --enable-mediacodec \
    --enable-decoder=h264,hevc,av1,vp9,aac,ac3,eac3,dca,truehd,mlp,mp3,opus,vorbis,flac,ass,ssa,subrip,webvtt,movtext,mjpeg,png,pcm_s16le,pcm_s24le,pcm_f32le \
    --enable-encoder=aac,png,mjpeg,webvtt,ass,ssa,pcm_s16le,h264_mediacodec \
    --enable-demuxer=matroska,mov,aac,mp3,flac,ogg,wav,ac3,eac3,dts,truehd,srt,webvtt,ass,avi,mpegts \
    --enable-muxer=mp4,ipod,mov,webvtt,ass,image2,null,wav,pcm_s16le \
    --enable-parser=h264,hevc,av1,vp9,aac,ac3,dca,mpegaudio,opus,vorbis,flac,mlp,mjpeg,png \
    --enable-bsf=h264_mp4toannexb,hevc_mp4toannexb,aac_adtstoasc,extract_extradata,vp9_superframe,vp9_superframe_split,null \
    --enable-protocol=file,pipe \
    --enable-filter=aresample,arnndn,atrim,adelay,asetpts,highpass,lowpass,scale,select,showinfo,showwavespic,aformat,anull,format,null,trim,setpts

make -j"$(nproc)"
$TC/bin/llvm-strip ffmpeg ffprobe
mkdir -p /out
cp ffmpeg /out/libffmpeg.so
cp ffprobe /out/libffprobe.so
file /out/libffmpeg.so /out/libffprobe.so
ls -la /out
