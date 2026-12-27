package com.vega.echoplay;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What a picker document id says about where the file is. Plain Java: unit-tested without a phone. */
final class PickedIds {
    private PickedIds() { }

    private static final Pattern PAGE_MAPPED = Pattern.compile("^(primary|home|raw|[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}):.*");
    private static final Pattern MEDIA_STORE = Pattern.compile("^(?:video|audio|image|document|msf):(\\d+)$");

    /** Ids js/saf-path.js turns into a path: phone storage, the Documents root, raw paths, SD cards / USB drives */
    static boolean pageMapsToPath(String docId) {
        return docId != null && PAGE_MAPPED.matcher(docId).matches();
    }

    /** The path js/saf-path.js gives for such an id, or null */
    static String path(String docId) {
        if (!pageMapsToPath(docId)) return null;
        String volume = docId.substring(0, docId.indexOf(':')), rest = docId.substring(volume.length() + 1);
        if ("raw".equals(volume)) return rest;
        return ("primary".equals(volume) ? "/storage/emulated/0/" : "home".equals(volume) ? "/storage/emulated/0/Documents/" : "/storage/" + volume + "/") + rest;
    }

    /** The MediaStore row id behind the Videos / Audio / Recent / Downloads roots ("video:42", "msf:123"), or null */
    static String mediaStoreId(String docId) {
        if (docId == null) return null;
        Matcher m = MEDIA_STORE.matcher(docId);
        return m.matches() ? m.group(1) : null;
    }
}
