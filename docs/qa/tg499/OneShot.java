import java.io.*; import java.net.*; import java.util.*; import java.util.concurrent.atomic.*;
import okhttp3.*; import okio.BufferedSink;
/** The same drop as Resend, and what else the retry is for, with three clients: as React Native builds it
 *  (today), with every body marked "one shot" (one-shot), and with retryOnConnectionFailure(false) (off). */
public class OneShot {
  static final AtomicInteger posts = new AtomicInteger(); static volatile String mode = "ok"; static boolean off = false;
  static final List<Socket> open = Collections.synchronizedList(new ArrayList<>());
  static void serve(ServerSocket s) { Thread t = new Thread(() -> { while (true) try { Socket c = s.accept(); open.add(c); new Thread(() -> one(c)).start(); } catch (IOException e) { return; } }); t.setDaemon(true); t.start(); }
  static void one(Socket c) { try { InputStream in = c.getInputStream(); while (true) {
      StringBuilder h = new StringBuilder(); int b; while (!h.toString().endsWith("\r\n\r\n")) { b = in.read(); if (b < 0) return; h.append((char) b); }
      int len = 0; for (String l : h.toString().split("\r\n")) if (l.toLowerCase().startsWith("content-length:")) len = Integer.parseInt(l.substring(15).trim());
      in.readNBytes(len); if (h.toString().startsWith("POST")) posts.incrementAndGet();
      if (mode.equals("drop")) { c.setSoLinger(true, 0); c.close(); return; }
      c.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes()); c.getOutputStream().flush(); } } catch (IOException e) { } }
  static RequestBody once(RequestBody b) { return new RequestBody() {
    public MediaType contentType() { return b.contentType(); } public long contentLength() throws IOException { return b.contentLength(); }
    public void writeTo(BufferedSink s) throws IOException { b.writeTo(s); } public boolean isOneShot() { return true; } }; }
  static void run(String name, String[] ips, boolean deadFirst, boolean warm, String then, boolean oneShot) throws Exception {
    posts.set(0); mode = "ok"; open.clear(); int port = 0; List<ServerSocket> ss = new ArrayList<>(); List<InetAddress> a = new ArrayList<>();
    for (int i = 0; i < ips.length; i++) { InetAddress x = InetAddress.getByName(ips[i]); a.add(x); if (deadFirst && i == 0) continue; ServerSocket s = new ServerSocket(port, 50, x); port = s.getLocalPort(); ss.add(s); serve(s); }
    OkHttpClient.Builder k = new OkHttpClient.Builder().proxy(Proxy.NO_PROXY).dns(h -> a);
    if (off) k.retryOnConnectionFailure(false); if (oneShot) k.addInterceptor(ch -> { Request q = ch.request(); return ch.proceed(q.body() == null ? q : q.newBuilder().method(q.method(), once(q.body())).build()); });
    OkHttpClient c = k.build(); String url = "http://api.test:" + port + "/rpc/x", out;
    if (warm) c.newCall(new Request.Builder().url(url).build()).execute().close();
    if (then.startsWith("closed")) { for (Socket s : open) s.close(); Thread.sleep(then.equals("closed") ? 200 : 10500); } else mode = then;
    try (Response r = c.newCall(new Request.Builder().url(url).post(RequestBody.create("{}", MediaType.parse("application/json"))).build()).execute()) { out = "HTTP " + r.code(); } catch (IOException e) { out = e.getClass().getSimpleName(); }
    System.out.printf("%-8s %-62s POST received: %d   the app sees: %s%n", off ? "off" : oneShot ? "one-shot" : "today", name, posts.get(), out); for (ServerSocket s : ss) s.close(); }
  public static void main(String[] x) throws Exception { String[] two = {"127.0.0.1", "127.0.0.2"};
    for (int m = 0; m < 3; m++) { boolean o = m == 1; off = m == 2;
      run("the server drops the connection after reading the request", two, false, true, "drop", o);
      run("the first address does not answer (a dead IPv6, a blocked IP)", two, true, false, "ok", o);
      run("a connection closed by the server just now", two, false, true, "closed", o); run("a connection closed by the server, idle for more than 10 s", two, false, true, "closed-idle", o); }
    System.exit(0); } }
