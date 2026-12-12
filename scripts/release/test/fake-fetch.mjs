// A fetch double that routes "METHOD url-prefix" to handlers and records every call.
// A handler returns { status, json } or { status, text }, or throws to simulate a network error.
export function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url: String(url), body: init.body, headers: init.headers ?? {} });
    const key = Object.keys(routes)
      .filter((k) => {
        const [m, prefix] = k.split(' ');
        return m === method && String(url).startsWith(prefix);
      })
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return response(599, { text: `no route for ${method} ${url}` });
    const handler = routes[key];
    const out = typeof handler === 'function' ? await handler({ url: String(url), init, calls }) : handler;
    return response(out.status ?? 200, out);
  };
  return { fetchImpl, calls };
}

function response(status, { json, text, bytes } = {}) {
  const bodyText = json !== undefined ? JSON.stringify(json) : (text ?? '');
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => bodyText,
    // A copy, so the ArrayBuffer is exactly these bytes and not Node's shared Buffer pool.
    arrayBuffer: async () => new Uint8Array(bytes ?? Buffer.from(bodyText)).buffer,
  };
}
