// fetch wrapper for the store APIs.
// Retries GET/PUT/PATCH/DELETE on 429, 5xx and network errors (4 tries in total).
// A POST is never retried unless the caller marks it safeToRetry: a retried POST
// can create a second App Store review submission, which cannot be deleted by API.
export class HttpError extends Error {
  constructor(method, url, status, body) {
    super(`${method} ${url} -> ${status}: ${String(body).slice(0, 2000)}`);
    this.name = 'HttpError';
    this.method = method;
    this.url = url;
    this.status = status;
    this.body = body;
  }
}

const MAX_TRIES = 4;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function request(
  url,
  { method = 'GET', headers = {}, body, fetchImpl = globalThis.fetch, sleep = defaultSleep, safeToRetry } = {},
) {
  const retryable = safeToRetry ?? method !== 'POST';
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, { method, headers, body });
    } catch (err) {
      if (retryable && attempt < MAX_TRIES) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      throw err;
    }
    if ((res.status === 429 || res.status >= 500) && retryable && attempt < MAX_TRIES) {
      await sleep(1000 * 2 ** (attempt - 1));
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new HttpError(method, url, res.status, text);
    return text ? JSON.parse(text) : null;
  }
}

export function jsonBody(payload) {
  return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
}
