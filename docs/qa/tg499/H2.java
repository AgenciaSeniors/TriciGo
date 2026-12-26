import java.io.*; import java.net.*; import java.util.*;
import okhttp3.*; import okhttp3.mockwebserver.*; import okio.BufferedSink;
/** HTTP/2, which is what the apps speak with Supabase. */
public class H2 {
  static RequestBody once(RequestBody b) { return new RequestBody() { public MediaType contentType() { return b.contentType(); } public long contentLength() throws IOException { return b.contentLength(); }
    public void writeTo(BufferedSink s) throws IOException { b.writeTo(s); } public boolean isOneShot() { return true; } }; }
  static void run(String name, SocketPolicy p, long idleMs, boolean oneShot) throws Exception {
    final boolean[] drop = {false}; List<MockWebServer> ss = new ArrayList<>(); List<InetAddress> a = new ArrayList<>(); int port = 0;
    for (String ip : new String[]{"127.0.0.1", "127.0.0.2"}) { MockWebServer s = new MockWebServer(); s.setProtocols(List.of(Protocol.H2_PRIOR_KNOWLEDGE));
      s.setDispatcher(new okhttp3.mockwebserver.Dispatcher() { public MockResponse dispatch(RecordedRequest r) { return drop[0] ? new MockResponse().setSocketPolicy(p) : new MockResponse().setBody("ok"); } });
      InetAddress x = InetAddress.getByName(ip); s.start(x, port); port = s.getPort(); a.add(x); ss.add(s); }
    OkHttpClient.Builder k = new OkHttpClient.Builder().proxy(Proxy.NO_PROXY).protocols(List.of(Protocol.H2_PRIOR_KNOWLEDGE)).dns(h -> a);
    if (oneShot) k.addInterceptor(ch -> { Request q = ch.request(); return ch.proceed(q.body() == null ? q : q.newBuilder().method(q.method(), once(q.body())).build()); });
    OkHttpClient c = k.build(); String url = "http://api.test:" + port + "/rpc/x", out; c.newCall(new Request.Builder().url(url).build()).execute().close(); Thread.sleep(idleMs); drop[0] = true;
    try (Response r = c.newCall(new Request.Builder().url(url).post(RequestBody.create("{}", MediaType.parse("application/json"))).build()).execute()) { out = "HTTP " + r.code(); } catch (IOException e) { out = e.getClass().getSimpleName(); }
    int n = 0; for (MockWebServer s : ss) for (RecordedRequest r; (r = s.takeRequest(200, java.util.concurrent.TimeUnit.MILLISECONDS)) != null; ) if ("POST".equals(r.getMethod())) n++;
    System.out.printf("%-8s %-60s POST received: %d   the app sees: %s%n", oneShot ? "one-shot" : "today", name, n, out); for (MockWebServer s : ss) try { s.shutdown(); } catch (Exception e) {} }
  public static void main(String[] x) throws Exception { java.util.logging.LogManager.getLogManager().reset(); for (boolean o : new boolean[]{false, true}) run("HTTP/2: dropped after the request arrives", SocketPolicy.DISCONNECT_AFTER_REQUEST, 0, o); System.exit(0); } }
