package com.vega.echoplay;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import org.junit.Test;

public class PickedStreamTest {

    @Test
    public void rangesOfA100ByteFile() {
        assertArrayEquals(new long[]{0, 99}, PickedStream.range("bytes=0-", 100));
        assertArrayEquals(new long[]{5, 9}, PickedStream.range("bytes=5-9", 100));
        assertArrayEquals(new long[]{90, 99}, PickedStream.range("bytes=-10", 100));
        assertArrayEquals(new long[]{0, 99}, PickedStream.range("bytes=-500", 100));
        assertArrayEquals(new long[]{95, 99}, PickedStream.range("bytes=95-500", 100));
        for (String bad : new String[]{"bytes=100-", "bytes=9-5", "bytes=-0", "bytes=-", "bytes=0-1,5-6", "bytes=99999999999999999999-"})
            assertNull(bad, PickedStream.range(bad, 100));
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[1024];
        int n;
        while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    @Test
    public void servesFullRangeHeadErrorsAndEvictsOldestSlot() throws Exception {
        File tmp = File.createTempFile("picked-stream-", ".bin");
        byte[] data = "0123456789".getBytes(StandardCharsets.US_ASCII);
        Files.write(tmp.toPath(), data);
        try (PickedStream ps = new PickedStream()) {
            FileChannel first = FileChannel.open(tmp.toPath(), StandardOpenOption.READ);
            String url = ps.add(first, "clip.bin");

            // Full GET
            HttpURLConnection full = (HttpURLConnection) new URL(url).openConnection();
            assertEquals(200, full.getResponseCode());
            assertArrayEquals(data, readAll(full.getInputStream()));
            full.disconnect();

            // Partial Range GET
            HttpURLConnection part = (HttpURLConnection) new URL(url).openConnection();
            part.setRequestProperty("Range", "bytes=2-5");
            assertEquals(206, part.getResponseCode());
            assertEquals("bytes 2-5/10", part.getHeaderField("Content-Range"));
            assertArrayEquals("2345".getBytes(StandardCharsets.US_ASCII), readAll(part.getInputStream()));
            part.disconnect();

            // HEAD
            HttpURLConnection head = (HttpURLConnection) new URL(url).openConnection();
            head.setRequestMethod("HEAD");
            assertEquals(200, head.getResponseCode());
            assertEquals("10", head.getHeaderField("Content-Length"));
            assertEquals(0, readAll(head.getInputStream()).length);
            head.disconnect();

            // Unsatisfiable range -> 416
            HttpURLConnection badRange = (HttpURLConnection) new URL(url).openConnection();
            badRange.setRequestProperty("Range", "bytes=50-60");
            assertEquals(416, badRange.getResponseCode());
            badRange.disconnect();

            // Unknown path -> 404
            HttpURLConnection missing = (HttpURLConnection) new URL(url.replace("/clip.bin", "/other.bin")).openConnection();
            assertEquals(404, missing.getResponseCode());
            missing.disconnect();

            // Adding 4 more channels evicts and closes the oldest (4-slot cap)
            FileChannel last = null;
            for (int i = 0; i < 4; i++) {
                last = FileChannel.open(tmp.toPath(), StandardOpenOption.READ);
                ps.add(last, "clip-" + i + ".bin");
            }
            assertFalse(first.isOpen());
            assertTrue(last.isOpen());
            HttpURLConnection evicted = (HttpURLConnection) new URL(url).openConnection();
            assertEquals(404, evicted.getResponseCode());
            evicted.disconnect();
        } finally {
            tmp.delete();
        }
    }
}
