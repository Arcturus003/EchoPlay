package com.vega.echoplay;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.UriPermission;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.nio.channels.FileChannel;
import java.util.concurrent.atomic.AtomicInteger;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.database.Cursor;
import android.content.pm.ActivityInfo;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Resolve a picker grant as a readable path, seekable stream or last-resort cache copy. */
@CapacitorPlugin(name = "Files", permissions = {
    @Permission(alias = "video", strings = { Manifest.permission.READ_MEDIA_VIDEO }),
    @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })   // the same up to Android 12
})
public class FilesPlugin extends Plugin {

    private static final boolean ALL_FILES = "github".equals(BuildConfig.FLAVOR);
    private static final String VIDEO = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "video" : "storage";

    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "video/*", "audio/*", "application/x-matroska", "application/octet-stream" });
        startActivityForResult(call, intent, "picked");
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.reject("cancelled");
            return;
        }
        Uri uri = data.getData();
        keepGrant(data, uri);
        resolveFile(uri, call, null);
    }

    /** Reopening from the history after a restart needs the grant kept, when the sender allows it. */
    private void keepGrant(Intent data, Uri uri) {
        if ((data.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) == 0 || DocumentsContract.isTreeUri(uri)) return;
        try { getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION); }
        catch (SecurityException ignored) { }
    }

    private PickedStream streams;
    private final AtomicInteger generation = new AtomicInteger();
    private volatile InputStream copying;
    private volatile boolean destroyed;
    private boolean clearing;

    private int cancelCurrent() {
        int id = generation.incrementAndGet();
        InputStream input = copying;
        if (input != null) new Thread(() -> { try { input.close(); } catch (IOException ignored) { } }).start();
        return id;
    }

    @PluginMethod public void cancelCopy(PluginCall call) {
        cancelCurrent();
        call.resolve();
    }

    @PluginMethod public void openContentUri(PluginCall call) {
        Uri uri = Uri.parse(call.getString("uri", ""));
        if (!"content".equals(uri.getScheme())) { call.reject("invalid_uri"); return; }
        resolveFile(uri, call, call.getString("cachedName"));
    }

    @PluginMethod public void pickedGrants(PluginCall call) {
        JSObject grants = new JSObject();
        File internal = new File(getContext().getCacheDir(), "picked");
        File external = getContext().getExternalCacheDir();
        for (UriPermission grant : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (!grant.isReadPermission() || DocumentsContract.isTreeUri(grant.getUri())) continue;
            String uri = grant.getUri().toString();
            grants.put(PickedCopy.slot(internal, uri).getAbsolutePath(), uri);
            if (external != null) grants.put(PickedCopy.slot(new File(external, "picked"), uri).getAbsolutePath(), uri);
        }
        call.resolve(grants);
    }

    @PluginMethod public void clearPickedCache(PluginCall call) {
        synchronized (this) {
            if (clearing) { call.reject("reset_in_progress"); return; }
            clearing = true;
            cancelCurrent();
        }
        new Thread(() -> {
            try {
                synchronized (copyLock) {
                    synchronized (this) {
                        if (streams != null) try { streams.close(); } finally { streams = null; }
                    }
                    File external = getContext().getExternalCacheDir();
                    if (external != null) PickedCopy.clear(new File(external, "picked"));
                    PickedCopy.clear(new File(getContext().getCacheDir(), "picked"));
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("clear_cache_failed", e);
            } finally {
                synchronized (this) { clearing = false; }
            }
        }).start();
    }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        cancelCurrent();
        synchronized (this) {
            if (streams != null) try { streams.close(); } catch (IOException ignored) { }
        }
        super.handleOnDestroy();
    }

    private void resolveFile(Uri uri, PluginCall call, String cachedName) {
        int id;
        synchronized (this) {
            if (clearing || destroyed) {
                if (call != null) call.reject("cancelled");
                return;
            }
            id = cancelCurrent();
        }
        new Thread(() -> {
            JSObject info = null;
            try {
                info = withStreamOrCopy(uri, describe(uri), id, cachedName);
                synchronized (this) {
                    if (generation.get() != id) throw new InterruptedIOException();
                    if (call == null) notifyListeners("openFile", info, true);
                    else if (info.has("noSpace")) call.reject("nospace");
                    else call.resolve(info);
                }
            } catch (Exception e) {
                boolean cancelled = generation.get() != id;
                // The page never learns this URL: free its slot, or it pushes out one the page still uses
                synchronized (this) { if (info != null && streams != null) streams.remove(info.getString("streamUrl")); }
                if (call != null) call.reject(cancelled ? "cancelled" : "copy_failed");
                else if (!cancelled) notifyListeners("openFile", new JSObject(), true);
            }
        }).start();
    }

    private static String safeName(String name) {
        String clean = (name == null ? "" : name).replaceAll("[/\\\\:*?\"<>|]", "_").trim();
        return clean.isEmpty() || ".".equals(clean) || "..".equals(clean) ? "video" : clean;
    }

    private JSObject withStreamOrCopy(Uri uri, JSObject info, int id, String cachedName) throws IOException {
        if (generation.get() != id) throw new InterruptedIOException();
        String path = info.getString("path");
        if ((path != null && new File(path).canRead()) || !"content".equals(uri.getScheme()) || DocumentsContract.isTreeUri(uri)) return info;
        info.remove("path");
        String name = safeName(info.getString("name"));
        info.put("virtualPath", uri.toString() + "#/" + name);
        if (cachedName != null && cachedName.equals(safeName(cachedName))) {
            synchronized (copyLock) {
                if (generation.get() != id) throw new InterruptedIOException();
                File existing = PickedCopy.file(pickedDir(), uri.toString(), cachedName);
                if (existing.isFile() && existing.canRead()) {
                    info.put("copyPath", existing.getAbsolutePath());
                    return info;
                }
            }
        }
        ParcelFileDescriptor fd;
        try { fd = getContext().getContentResolver().openFileDescriptor(uri, "r"); }
        catch (java.io.FileNotFoundException e) { fd = null; } // providers exposing a subsection via openInputStream
        if (fd == null) return copy(uri, info, name, id, getContext().getContentResolver().openInputStream(uri));
        ParcelFileDescriptor.AutoCloseInputStream input = new ParcelFileDescriptor.AutoCloseInputStream(fd);
        boolean retained = false;
        try {
            FileChannel channel = input.getChannel();
            boolean seekable = false;
            try { seekable = channel.size() > 0 && channel.position(0).position() == 0; }
            catch (IOException ignored) { /* pipe */ }
            if (!seekable) return copy(uri, info, name, id, input);
            synchronized (this) {
                if (destroyed || generation.get() != id) throw new InterruptedIOException();
                if (streams == null) streams = new PickedStream();
                info.put("streamUrl", streams.add(channel, Uri.encode(name)));
                retained = true;
            }
            return info;
        } finally { if (!retained) input.close(); }
    }

    private final Object copyLock = new Object();

    private File pickedDir() {
        File cache = getContext().getExternalCacheDir();
        return new File(cache != null ? cache : getContext().getCacheDir(), "picked");
    }

    private JSObject copy(Uri uri, JSObject info, String name, int id, InputStream source) throws IOException {
        try (InputStream input = source) {
            long size = -1;
            try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
                if (c != null && c.moveToFirst() && !c.isNull(0)) size = c.getLong(0);
            } catch (Exception ignored) { }
            synchronized (copyLock) {
                if (generation.get() != id) throw new InterruptedIOException();
                File dir = pickedDir();
                dir.mkdirs();
                if (size > 0 && size > dir.getUsableSpace()) { info.put("noSpace", true); return info; }
                long[] last = { -500 };
                try {
                    JSObject start = new JSObject();
                    start.put("percent", 0);
                    notifyListeners("copyProgress", start);
                    copying = input;
                    if (generation.get() != id) throw new InterruptedIOException();
                    File out = PickedCopy.save(dir, uri.toString(), name, size, input, (written, total) -> {
                        if (generation.get() != id) throw new InterruptedIOException();
                        long now = android.os.SystemClock.elapsedRealtime();
                        if (now - last[0] < 250) return;
                        last[0] = now;
                        JSObject event = new JSObject();
                        event.put("loaded", written);
                        event.put("percent", total > 0 ? (int)Math.min(100, 100.0 * written / total) : -1);
                        notifyListeners("copyProgress", event);
                    });
                    info.put("copyPath", out.getAbsolutePath());
                } finally {
                    copying = null;
                    JSObject event = new JSObject();
                    event.put("done", true);
                    notifyListeners("copyProgress", event);
                }
            }
            return info;
        }
    }

    /** value: videos can be opened by path; allFiles: so can everything else (the history copy in Documents/) */
    @PluginMethod
    public void hasAllFilesAccess(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("value", ALL_FILES ? Environment.isExternalStorageManager() : getPermissionState(VIDEO) == PermissionState.GRANTED);
        ret.put("allFiles", Environment.isExternalStorageManager());
        ret.put("documentsBackup", ALL_FILES);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAllFilesAccess(PluginCall call) {
        // Refused twice, Android no longer asks: only the app's settings page can give the access then
        if (!ALL_FILES && getPermissionState(VIDEO) != PermissionState.DENIED) {
            requestPermissionForAlias(VIDEO, call, "accessAnswered");
            return;
        }
        Intent intent = new Intent(ALL_FILES ? Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION : Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PermissionCallback
    private void accessAnswered(PluginCall call) {
        call.resolve();
    }

    /** The screen stays on only while a video plays. */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        Activity a = getActivity();
        if (a != null) {
            a.runOnUiThread(() -> {
                if (a.isDestroyed()) return;
                if (on) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        call.resolve();
    }

    /** Phone-player fullscreen: system bars hidden (an edge swipe shows them briefly), screen turned to fit the video. */
    @PluginMethod
    public void setImmersive(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        boolean portrait = Boolean.TRUE.equals(call.getBoolean("portrait", false));
        Activity a = getActivity();
        if (a != null) {
            a.runOnUiThread(() -> {
                if (a.isDestroyed()) return;
                WindowInsetsControllerCompat c = WindowCompat.getInsetsController(a.getWindow(), a.getWindow().getDecorView());
                if (on) {
                    c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    c.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    c.show(WindowInsetsCompat.Type.systemBars());
                }
                // Video also covers the camera notch
                WindowManager.LayoutParams lp = a.getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = on ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                a.getWindow().setAttributes(lp);
                // The screen turns the way the video is shot: sideways for a wide one, upright for a tall one
                a.setRequestedOrientation(!on ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        : portrait ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            });
        }
        call.resolve();
    }

    /** "Open with EchoPlay" from a file manager; kept until the page listens (cold start). */
    void openIntent(Intent intent) {
        if (intent == null) return;
        // VIEW: "Open with"; SEND: the share menu, the file comes as EXTRA_STREAM
        Uri uri = Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getData()
            : Intent.ACTION_SEND.equals(intent.getAction()) ? intent.getParcelableExtra(Intent.EXTRA_STREAM) : null;
        if (uri == null) return;
        keepGrant(intent, uri);
        resolveFile(uri, null, null);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        openIntent(intent);
    }

    @Override
    public void load() {
        openIntent(getActivity().getIntent());
    }

    /** Resolve file and document URIs to a local path when one is available. */
    private JSObject describe(Uri uri) {
        JSObject ret = new JSObject();
        ret.put("uri", uri.toString());
        if ("file".equals(uri.getScheme())) ret.put("path", uri.getPath());
        String docId = null;
        try {
            if (DocumentsContract.isTreeUri(uri)) docId = DocumentsContract.getTreeDocumentId(uri);
            else if (DocumentsContract.isDocumentUri(getContext(), uri)) docId = DocumentsContract.getDocumentId(uri);
        } catch (IllegalArgumentException ignored) { }
        String documentPath = PickedIds.path(docId);
        if (documentPath != null) ret.put("path", documentPath);
        // The picker's Videos / Audio / Recent / Downloads roots give MediaStore ids ("video:42",
        // "msf:123"); the MediaStore files table holds them all, with the real path in _data
        String rowId = PickedIds.mediaStoreId(docId);
        if (rowId != null) {
            // The row's own URI: a query over the whole table hides other apps' videos, the row URI doesn't
            String kind = docId.substring(0, docId.indexOf(':'));
            Uri table = "video".equals(kind) ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : "audio".equals(kind) ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                : "image".equals(kind) ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                : MediaStore.Files.getContentUri("external");
            try (Cursor c = getContext().getContentResolver().query(android.content.ContentUris.withAppendedId(table, Long.parseLong(rowId)),
                    new String[] { "_data" }, null, null, null)) {
                String p = (c != null && c.moveToFirst()) ? c.getString(0) : null;
                if (p != null && p.startsWith("/")) ret.put("path", p);
                else android.util.Log.w("EchoPlay", "MediaStore has no path for " + rowId + " (rows: " + (c == null ? -1 : c.getCount()) + ")");
            } catch (Exception e) { android.util.Log.w("EchoPlay", "MediaStore lookup failed", e); }
        }
        String name = uri.getLastPathSegment();
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) { }
            // "Open with" from MediaStore or a file manager's FileProvider: no document id, but most
            // of them still answer the old _data column with the real path
            if (docId == null) {
                try (Cursor c = getContext().getContentResolver().query(uri, new String[] { "_data" }, null, null, null)) {
                    String p = (c != null && c.moveToFirst()) ? c.getString(0) : null;
                    if (p != null && p.startsWith("/")) ret.put("path", p);
                } catch (Exception ignored) { }
            }
        }
        ret.put("name", name);
        return ret;
    }
}
