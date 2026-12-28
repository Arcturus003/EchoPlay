package com.vega.echoplay;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class PickedIdsTest {

    @Test
    public void resolvesStorageDocumentIds() {
        assertEquals("/storage/emulated/0/Movies/a.mkv", PickedIds.path("primary:Movies/a.mkv"));
        assertEquals("/storage/emulated/0", PickedIds.path("primary:"));
        assertEquals("/storage/emulated/0/Documents/a.mkv", PickedIds.path("home:a.mkv"));
        assertEquals("/storage/emulated/0/Download/a.mkv", PickedIds.path("raw:/storage/emulated/0/Download/a.mkv"));
        assertEquals("/storage/1A2B-3C4D/Movies/a.mkv", PickedIds.path("1A2B-3C4D:Movies/a.mkv"));
        assertEquals("/storage/emulated/0/Movies/Episode\n1.mkv", PickedIds.path("primary:Movies/Episode\n1.mkv"));
        assertNull(PickedIds.path("primary:Movies/../a.mkv"));
        assertNull(PickedIds.path("raw:relative/a.mkv"));
        assertNull(PickedIds.path("raw:/storage/../etc/passwd"));
        assertNull(PickedIds.path("video:42"));
        assertNull(PickedIds.path(null));
    }

    @Test
    public void mediaStoreAndCloudIdsAreNotPaths() {
        assertNull(PickedIds.path("msf:123"));
        assertNull(PickedIds.path("acc=1;doc=encoded=abc"));
        assertNull(PickedIds.path("1234"));
    }

    @Test
    public void mediaStoreIdIsTheRowNumber() {
        assertEquals("42", PickedIds.mediaStoreId("video:42"));
        assertEquals("7", PickedIds.mediaStoreId("audio:7"));
        assertEquals("123", PickedIds.mediaStoreId("msf:123"));
        assertNull(PickedIds.mediaStoreId("video:42/x"));
        assertNull(PickedIds.mediaStoreId("primary:Movies/a.mkv"));
        assertNull(PickedIds.mediaStoreId(null));
    }
}
