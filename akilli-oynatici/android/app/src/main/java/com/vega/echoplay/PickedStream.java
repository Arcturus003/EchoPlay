package com.vega.echoplay;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** A short-lived, unguessable URL per picker grant. Positional reads keep concurrent probes independent. */
final class PickedStream implements Closeable {
    private final ServerSocket server;
    private final LinkedHashMap<String, FileChannel> sources = new LinkedHashMap<>();
    private final ExecutorService clients = new ThreadPoolExecutor(0, 12, 30, TimeUnit.SECONDS, new SynchronousQueue<>());
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)", Pattern.CASE_INSENSITIVE);

    PickedStream() throws IOException {
        server = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket socket = server.accept();
                    try { clients.execute(() -> serve(socket)); }
                    catch (RejectedExecutionException e) { socket.close(); }
                } catch (IOException e) { break; }
            }
        }, "EchoPlay-FD").start();
    }

    synchronized String add(FileChannel channel, String encodedName) throws IOException {
        if (server.isClosed()) throw new IOException("Closed");
        if (sources.size() >= 4) sources.remove(sources.keySet().iterator().next()).close();
        String path = "/fd/" + UUID.randomUUID() + "/" + encodedName;
        sources.put(path, channel);
        return "http://127.0.0.1:" + server.getLocalPort() + path;
    }

    synchronized void remove(String url) {
        if (url == null) return;
        FileChannel channel = sources.remove(url.substring(url.indexOf("/fd/")));
        if (channel != null) try { channel.close(); } catch (IOException ignored) { }
    }

    @Override public synchronized void close() throws IOException {
        server.close();
        clients.shutdownNow();
        for (FileChannel channel : sources.values()) try { channel.close(); } catch (IOException ignored) { }
        sources.clear();
    }

    static long[] range(String value, long size) {
        Matcher m = RANGE.matcher(value);
        if (!m.matches()) return null;
        try {
            if (m.group(1).isEmpty()) {
                long suffix = Long.parseLong(m.group(2));
                return suffix > 0 ? new long[]{Math.max(0, size - suffix), size - 1} : null;
            }
            long start = Long.parseLong(m.group(1));
            long end = m.group(2).isEmpty() ? size - 1 : Math.min(size - 1, Long.parseLong(m.group(2)));
            return start <= end ? new long[]{start, end} : null;
        } catch (NumberFormatException e) { return null; }
    }

    private void serve(Socket socket) {
        try (Socket client = socket) {
            client.setSoTimeout(5000);
            InputStream in = new BufferedInputStream(client.getInputStream());
            StringBuilder header = new StringBuilder();
            while (header.length() < 16384) {
                int b = in.read();
                if (b < 0) return;
                header.append((char)b);
                int n = header.length();
                if (b == 10 && n >= 4 && header.substring(n - 4).equals("\r\n\r\n")) break;
            }
            if (header.length() >= 16384) return;
            String[] lines = header.toString().split("\r\n");
            String[] request = lines[0].split(" ");
            if (request.length != 3 || !(request[0].equals("GET") || request[0].equals("HEAD"))) return;
            FileChannel source;
            synchronized (this) { source = sources.get(request[1]); }
            OutputStream out = client.getOutputStream();
            if (source == null) {
                out.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                return;
            }
            long size = source.size();
            String value = null;
            for (String line : lines) if (line.regionMatches(true, 0, "Range:", 0, 6)) value = line.substring(6).trim();
            long[] span = value == null ? new long[]{0, size - 1} : range(value, size);
            String status = span == null ? "416 Range Not Satisfiable" : value == null ? "200 OK" : "206 Partial Content";
            String type = URLConnection.guessContentTypeFromName(request[1]);
            String headers = "HTTP/1.1 " + status + "\r\nConnection: close\r\nAccept-Ranges: bytes\r\n"
                + "Access-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nContent-Type: " + (type == null ? "application/octet-stream" : type)
                + "\r\nContent-Length: " + (span == null ? 0 : span[1] - span[0] + 1)
                + (value == null ? "" : "\r\nContent-Range: bytes " + (span == null ? "*" : span[0] + "-" + span[1]) + "/" + size);
            out.write((headers + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            if (span == null || size == 0 || request[0].equals("HEAD")) return;
            ByteBuffer buf = ByteBuffer.allocate((int)Math.min(128 * 1024, span[1] - span[0] + 1));
            for (long pos = span[0]; pos <= span[1]; ) {
                buf.clear();
                buf.limit((int)Math.min(buf.capacity(), span[1] - pos + 1));
                int n = source.read(buf, pos);
                if (n <= 0) break;
                out.write(buf.array(), 0, n);
                pos += n;
            }
        } catch (IOException ignored) { /* seeks close old requests */ }
    }
}
