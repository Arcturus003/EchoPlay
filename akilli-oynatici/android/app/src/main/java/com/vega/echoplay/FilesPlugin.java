package com.vega.echoplay;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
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
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * File and folder picking for the Android build. ffmpeg (Node side) needs real paths, so the picker's
 * document ids go to the page, which turns them into paths (js/saf-path.js). Reading those paths
 * needs "all files access" (MANAGE_EXTERNAL_STORAGE).
 */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {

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
        new Thread(() -> {
            JSObject info = withLocalCopy(uri, describe(uri));
            if (info.has("noSpace")) call.reject("nospace");
            else call.resolve(info);
        }).start();
    }

    /**
     * A file with no local path (Drive, other cloud apps): copy it to the app's cache so ffmpeg can
     * read it. Only the latest copy is kept. Folders are never copied. No room for it: noSpace is set.
     */
    private JSObject withLocalCopy(Uri uri, JSObject info) {
        if (info.has("path") || PickedIds.pageMapsToPath(info.getString("docId")) || !"content".equals(uri.getScheme()) || DocumentsContract.isTreeUri(uri)) return info;
        File dir = new File(getContext().getExternalCacheDir(), "picked");
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        dir.mkdirs();
        String name = info.getString("name", "video").replaceAll("[/\\\\:*?\"<>|]", "_");
        File out = new File(dir, name);
        long size = -1;
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) size = c.getLong(0);
        } catch (Exception ignored) { }
        if (size > 0 && size > dir.getUsableSpace()) { info.put("noSpace", true); return info; }
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) return info;
            byte[] buf = new byte[1 << 16];
            for (int n; (n = in.read(buf)) > 0; ) os.write(buf, 0, n);
            info.put("path", out.getAbsolutePath());
        } catch (Exception e) {
            out.delete();
        }
        return info;
    }

    @PluginMethod
    public void hasAllFilesAccess(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("value", Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAllFilesAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    /** The screen stays on only while a video plays. */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    /** Phone-player fullscreen: system bars hidden (an edge swipe shows them briefly), screen turned to fit the video. */
    @PluginMethod
    public void setImmersive(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        boolean portrait = Boolean.TRUE.equals(call.getBoolean("portrait", false));
        Activity a = getActivity();
        a.runOnUiThread(() -> {
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(a.getWindow(), a.getWindow().getDecorView());
            if (on) {
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                c.show(WindowInsetsCompat.Type.systemBars());
            }
            // Video also covers the camera notch
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = a.getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = on ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                a.getWindow().setAttributes(lp);
            }
            // The screen turns the way the video is shot: sideways for a wide one, upright for a tall one
            a.setRequestedOrientation(!on ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    : portrait ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        });
        call.resolve();
    }

    /** "Open with EchoPlay" from a file manager; kept until the page listens (cold start). */
    void openIntent(Intent intent) {
        if (intent == null) return;
        // VIEW: "Open with"; SEND: the share menu, the file comes as EXTRA_STREAM
        Uri uri = Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getData()
            : Intent.ACTION_SEND.equals(intent.getAction()) ? intent.getParcelableExtra(Intent.EXTRA_STREAM) : null;
        if (uri == null) return;
        new Thread(() -> notifyListeners("openFile", withLocalCopy(uri, describe(uri)), true)).start();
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

    /** { docId, path, name, uri }: path for file:// URIs, docId for document URIs (the page maps it). */
    private JSObject describe(Uri uri) {
        JSObject ret = new JSObject();
        ret.put("uri", uri.toString());
        if ("file".equals(uri.getScheme())) ret.put("path", uri.getPath());
        try {
            if (DocumentsContract.isTreeUri(uri)) ret.put("docId", DocumentsContract.getTreeDocumentId(uri));
            else if (DocumentsContract.isDocumentUri(getContext(), uri)) ret.put("docId", DocumentsContract.getDocumentId(uri));
        } catch (IllegalArgumentException ignored) { }
        // The picker's Videos / Audio / Recent / Downloads roots give MediaStore ids ("video:42",
        // "msf:123"); the MediaStore files table holds them all, with the real path in _data
        String rowId = PickedIds.mediaStoreId(ret.getString("docId"));
        if (rowId != null) {
            // The row's own URI: a query over the whole table hides other apps' videos, the row URI doesn't
            String kind = ret.getString("docId").substring(0, ret.getString("docId").indexOf(':'));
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
            if (!ret.has("docId")) {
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
