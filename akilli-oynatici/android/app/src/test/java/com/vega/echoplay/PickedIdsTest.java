package com.vega.echoplay;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PickedIdsTest {

    @Test
    public void storageIdsAreMappedByThePage() {
        assertTrue(PickedIds.pageMapsToPath("primary:Movies/a.mkv"));
        assertTrue(PickedIds.pageMapsToPath("home:a.mkv"));
        assertTrue(PickedIds.pageMapsToPath("raw:/storage/emulated/0/Download/a.mkv"));
        assertTrue(PickedIds.pageMapsToPath("1A2B-3C4D:Movies/a.mkv"));
    }

    @Test
    public void pathIsTheOneThePageUses() {
        assertEquals("/storage/emulated/0/Movies/a.mkv", PickedIds.path("primary:Movies/a.mkv"));
        assertEquals("/storage/emulated/0/Documents/a.mkv", PickedIds.path("home:a.mkv"));
        assertEquals("/storage/emulated/0/Download/a.mkv", PickedIds.path("raw:/storage/emulated/0/Download/a.mkv"));
        assertEquals("/storage/1A2B-3C4D/Movies/a.mkv", PickedIds.path("1A2B-3C4D:Movies/a.mkv"));
        assertNull(PickedIds.path("video:42"));
        assertNull(PickedIds.path(null));
    }

    @Test
    public void mediaStoreAndCloudIdsAreNot() {
        assertFalse(PickedIds.pageMapsToPath("video:42"));
        assertFalse(PickedIds.pageMapsToPath("msf:123"));
        assertFalse(PickedIds.pageMapsToPath("acc=1;doc=encoded=abc"));   // Drive
        assertFalse(PickedIds.pageMapsToPath("1234"));                    // old Downloads provider
        assertFalse(PickedIds.pageMapsToPath(null));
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
