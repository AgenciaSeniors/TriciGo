import java.io.*; import java.net.*; import java.util.*; import java.util.concurrent.atomic.*;
import okhttp3.*;
/** One POST. The server reads it whole and drops the connection without an answer. How many arrive? */
public class Resend {
  static final AtomicInteger posts = new AtomicInteger(); static volatile boolean drop = false;
  static void serve(ServerSocket s) { new Thread(() -> { while (true) try { Socket c = s.accept(); new Thread(() -> one(c)).start(); } catch (IOException e) { return; } }) {{ setDaemon(true); }}.start(); }
  static void one(Socket c) { try { InputStream in = c.getInputStream(); while (true) {
      StringBuilder h = new StringBuilder(); int b; while (!h.toString().endsWith("\r\n\r\n")) { b = in.read(); if (b < 0) return; h.append((char) b); }
      int len = 0; for (String l : h.toString().split("\r\n")) if (l.toLowerCase().startsWith("content-length:")) len = Integer.parseInt(l.substring(15).trim());
      in.readNBytes(len); if (h.toString().startsWith("POST")) posts.incrementAndGet();
      if (drop) { c.setSoLinger(true, 0); c.close(); return; }
      c.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes()); c.getOutputStream().flush(); } } catch (IOException e) { } }
  static void run(String name, int ips, boolean warm, boolean retry) throws Exception {
    posts.set(0); drop = false; ServerSocket[] ss = new ServerSocket[ips]; List<InetAddress> a = new ArrayList<>(); int port = 0;
    for (int i = 0; i < ips; i++) { InetAddress x = InetAddress.getByName("127.0.0." + (i + 1)); ss[i] = new ServerSocket(port, 50, x); port = ss[i].getLocalPort(); a.add(x); serve(ss[i]); }
    // What React Native builds (OkHttpClientProvider.createClientBuilder): no timeouts, everything else by default.
    OkHttpClient c = new OkHttpClient.Builder().proxy(Proxy.NO_PROXY).dns(h -> a).retryOnConnectionFailure(retry).build();
    String url = "http://api.test:" + port + "/rpc/add_tip"; String out;
    if (warm) c.newCall(new Request.Builder().url(url).build()).execute().close();
    drop = true;
    try (Response r = c.newCall(new Request.Builder().url(url).post(RequestBody.create("{\"p\":250}", MediaType.parse("application/json"))).build()).execute()) { out = "HTTP " + r.code(); } catch (IOException e) { out = e.getClass().getSimpleName(); }
    System.out.printf("%-58s POST received: %d   the app sees: %s%n", name, posts.get(), out); for (ServerSocket s : ss) s.close(); }
  public static void main(String[] x) throws Exception {
    run("new connection, 1 address", 1, false, true); run("new connection, 2 addresses", 2, false, true); run("open connection, 1 address", 1, true, true);
    run("open connection, 2 addresses", 2, true, true); run("open connection, 4 addresses", 4, true, true); run("open connection, 2 addresses, retryOnConnectionFailure=false", 2, true, false); System.exit(0); } }
