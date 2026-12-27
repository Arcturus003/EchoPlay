package com.vega.echoplay;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertNull;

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
}
