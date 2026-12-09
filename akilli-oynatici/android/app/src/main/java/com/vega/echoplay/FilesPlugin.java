package com.vega.echoplay;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.database.Cursor;
import android.view.WindowManager;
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
        call.resolve(describe(data.getData()));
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

    /** "Open with EchoPlay" from a file manager; kept until the page listens (cold start). */
    void openIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return;
        notifyListeners("openFile", describe(intent.getData()), true);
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
