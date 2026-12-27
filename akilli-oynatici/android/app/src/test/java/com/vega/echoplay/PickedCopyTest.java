package com.vega.echoplay;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.*;

public class PickedCopyTest {
    @Rule public TemporaryFolder cache = new TemporaryFolder();

    @Test public void rangesSupportLargeFilesAndRejectInvalidOffsets() {
        long size = 5_000_000_000L;
        assertArrayEquals(new long[]{100, 199}, PickedStream.range("bytes=100-199", size));
        assertArrayEquals(new long[]{size - 1, size - 1}, PickedStream.range("bytes=4999999999-", size));
        assertArrayEquals(new long[]{size - 32, size - 1}, PickedStream.range("bytes=-32", size));
        assertNull(PickedStream.range("bytes=5000000000-", size));
        assertNull(PickedStream.range("bytes=2-1", size));
        assertNull(PickedStream.range("bytes=-", size));
    }

    @Test public void interruptedCopyKeepsTheLastVideoAndStablePath() throws IOException {
        File dir = cache.newFolder();
        byte[] data = { 1, 2 };
        File first = PickedCopy.save(dir, "content://a", "01.mkv", 2, new ByteArrayInputStream(data));
        try {
            PickedCopy.save(dir, "content://a", "01.mkv", 2, new ByteArrayInputStream(new byte[] { 3 }));
            fail("Short copy accepted");
        } catch (IOException expected) {
            assertArrayEquals(data, Files.readAllBytes(first.toPath()));
        }
        assertEquals(first, PickedCopy.save(dir, "content://a", "01.mkv", -1, new ByteArrayInputStream(data)));
        File second = PickedCopy.save(dir, "content://b", "01.mkv", 2, new ByteArrayInputStream(data));
        assertNotEquals(first, second);
        assertFalse(first.exists());
        assertArrayEquals(data, Files.readAllBytes(second.toPath()));
    }

    @Test public void clearingPickedCacheRemovesCopiesAndPartialFilesOnly() throws IOException {
        File parent = cache.newFolder();
        File dir = new File(parent, "picked");
        File original = new File(parent, "original.mkv");
        Files.write(original.toPath(), new byte[]{1});
        File copied = PickedCopy.save(dir, "content://cloud/1", "01.mkv", 1, new ByteArrayInputStream(new byte[]{1}));
        assertEquals(copied, PickedCopy.file(dir, "content://cloud/1", "01.mkv"));
        File.createTempFile("copy-", ".part", dir);

        PickedCopy.clear(dir);
        PickedCopy.clear(dir);
        assertFalse(dir.exists());
        assertTrue(original.exists());
    }
}
