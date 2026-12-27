package com.vega.echoplay;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;

final class PickedCopy {
    interface ProgressListener {
        void onProgress(long copiedBytes, long totalBytes) throws IOException;
    }

    static File save(File dir, String uri, String name, long size, InputStream source) throws IOException {
        return save(dir, uri, name, size, source, null);
    }

    // Two providers can both call their file "01.mkv".
    static File slot(File dir, String uri) {
        return new File(dir, UUID.nameUUIDFromBytes(uri.getBytes(StandardCharsets.UTF_8)).toString());
    }

    static File file(File dir, String uri, String name) {
        return new File(slot(dir, uri), name);
    }

    static File save(File dir, String uri, String name, long size, InputStream source, ProgressListener progress) throws IOException {
        File out = file(dir, uri, name);
        File slot = out.getParentFile();
        File tmp = null;
        try {
            try (InputStream in = source) {
                if (in == null) throw new IOException("No input stream");
                Files.createDirectories(slot.toPath());
                tmp = File.createTempFile("copy-", ".part", dir);
                long written = 0;
                byte[] buf = new byte[128 * 1024];
                try (OutputStream outStream = Files.newOutputStream(tmp.toPath())) {
                    int n;
                    while ((n = in.read(buf)) >= 0) {
                        if (n == 0) continue;
                        outStream.write(buf, 0, n);
                        written += n;
                        if (progress != null) progress.onProgress(written, size);
                    }
                }
                if (written == 0 || (size > 0 && written != size)) throw new IOException("Incomplete copy");
                if (progress != null) progress.onProgress(written, size);
            }
            Files.move(tmp.toPath(), out.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            if (tmp != null) tmp.delete();
        }
        // Only reclaim older copies after the new one is ready.
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) {
            File[] files = f.listFiles();
            if (files != null) for (File child : files) if (!child.equals(out)) child.delete();
            if (!f.equals(slot)) f.delete();
        }
        return out;
    }

    static void clear(File dir) throws IOException {
        Path root = dir.toPath();
        if (!Files.exists(root, LinkOption.NOFOLLOW_LINKS)) return;
        List<Path> paths;
        try (Stream<Path> walk = Files.walk(root)) {
            paths = walk.sorted(Comparator.reverseOrder()).collect(Collectors.toList());
        }
        for (Path path : paths) Files.deleteIfExists(path);
    }
}
