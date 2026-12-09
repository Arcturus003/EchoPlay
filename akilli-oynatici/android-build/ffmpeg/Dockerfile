# Cross-compiles LGPL ffmpeg/ffprobe for Android arm64 (see build.sh).
# Sources are downloaded once into dl/ (git-ignored) and pinned by SHA256 here.
FROM ubuntu:24.04

RUN apt-get update && apt-get install -y --no-install-recommends \
        gcc libc6-dev make cmake pkg-config unzip xz-utils file python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY dl/android-ndk-r27c-linux.zip dl/ffmpeg-8.0.1.tar.xz dl/chromaprint-1.5.1.tar.gz ./
RUN echo "59c2f6dc96743b5daf5d1626684640b20a6bd2b1d85b13156b90333741bad5cc  android-ndk-r27c-linux.zip" | sha256sum -c - \
    && echo "05ee0b03119b45c0bdb4df654b96802e909e0a752f72e4fe3794f487229e5a41  ffmpeg-8.0.1.tar.xz" | sha256sum -c - \
    && echo "a1aad8fa3b8b18b78d3755b3767faff9abb67242e01b478ec9a64e190f335e1c  chromaprint-1.5.1.tar.gz" | sha256sum -c - \
    && unzip -q android-ndk-r27c-linux.zip -d /opt && rm android-ndk-r27c-linux.zip \
    && tar xf ffmpeg-8.0.1.tar.xz && rm ffmpeg-8.0.1.tar.xz \
    && tar xf chromaprint-1.5.1.tar.gz && rm chromaprint-1.5.1.tar.gz

ENV NDK=/opt/android-ndk-r27c
COPY build.sh /src/build.sh
RUN sed -i 's/\r$//' /src/build.sh && chmod +x /src/build.sh
CMD ["/src/build.sh"]
