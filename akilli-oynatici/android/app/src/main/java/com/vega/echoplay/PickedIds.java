package com.vega.echoplay;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What a picker document id says about where the file is. Plain Java: unit-tested without a phone. */
final class PickedIds {
    private PickedIds() { }

    private static final Pattern PATH_ID = Pattern.compile("^(primary|home|raw|[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}):.*", Pattern.DOTALL);
    private static final Pattern MEDIA_STORE = Pattern.compile("^(?:video|audio|image|document|msf):(\\d+)$");

    /** Phone storage, Documents, raw paths, and SD card or USB volumes. */
    static String path(String docId) {
        if (docId == null || !PATH_ID.matcher(docId).matches()) return null;
        int colon = docId.indexOf(':');
        String volume = docId.substring(0, colon), rest = docId.substring(colon + 1);
        if ("raw".equals(volume)) {
            if (!rest.startsWith("/")) return null;
            for (String part : rest.split("/")) if ("..".equals(part)) return null;
            return rest;
        }
        String base = "primary".equals(volume) ? "/storage/emulated/0"
            : "home".equals(volume) ? "/storage/emulated/0/Documents"
            : "/storage/" + volume;
        StringBuilder out = new StringBuilder(base);
        for (String part : rest.split("/")) {
            if (part.isEmpty()) continue;
            if ("..".equals(part)) return null;
            out.append('/').append(part);
        }
        return out.toString();
    }

    /** The MediaStore row id behind the Videos / Audio / Recent / Downloads roots ("video:42", "msf:123"), or null */
    static String mediaStoreId(String docId) {
        if (docId == null) return null;
        Matcher m = MEDIA_STORE.matcher(docId);
        return m.matches() ? m.group(1) : null;
    }
}
