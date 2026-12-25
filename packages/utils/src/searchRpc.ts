// The questions of the search box to our own database: places (search_pois_smart) and streets
// (search_streets). Asked with the public key they ran as `anon`, which the server cuts at 3 s: the
// first search after a quiet while takes longer, came back as a 500 with 57014, and the app blamed the
// connection (P33). With the session of the person the cut is at 8 s.

/** What the server answers when it cuts a question that takes too long (query_canceled). */
const CUT_SHORT = '57014';
/** A little more than the server gives: 8 s with a session; without one, 3 s and the second question. */
const DEADLINE_MS = { session: 9000, anon: 6000 };
/** The session is in memory. When it has to be renewed first, the search does not wait for it. */
const TOKEN_WAIT_MS = 300;

/**
 * What the search takes from the app's Supabase client. The three go together: the token of a person is
 * sent only to the address of the client that gave it.
 */
export interface SearchClient {
  url: string;
  key: string;
  readToken: () => Promise<string | null | undefined>;
}
let registered: SearchClient | null = null;

/** @tricigo/api registers its client: this package has none. Without one the search asks as a guest. */
export function setSearchClient(client: SearchClient | null): void {
  registered = client;
}

/** The project of the variables, for a guest. Each name is written whole: the bundlers replace only that. */
function guest(): SearchClient {
  return {
    url: (typeof process !== 'undefined' && (process.env?.NEXT_PUBLIC_SUPABASE_URL ?? process.env?.EXPO_PUBLIC_SUPABASE_URL)) || '',
    key: (typeof process !== 'undefined' && (process.env?.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY)) || '',
    readToken: async () => null,
  };
}

async function sessionToken(readToken: SearchClient['readToken']): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), TOKEN_WAIT_MS); });
    return (await Promise.race([readToken(), late])) || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The rows, or null when there was no answer. Asked once more when the server did not take the token of
 * the person, or cut a guest short: what it read stays in its memory, and the second time is quick. Not
 * after the 8 s of a person: there is no time left to wait for another, and it would run for nobody.
 */
export async function askSearchRpc(
  name: 'search_pois_smart' | 'search_streets',
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>[] | null> {
  // One client from here to the end, also if the app registers another one meanwhile.
  const { url, key, readToken } = registered ?? guest();
  if (!url || !key || signal?.aborted) return null;

  const token = await sessionToken(readToken);
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, token ? DEADLINE_MS.session : DEADLINE_MS.anon);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    let bearer = token ?? key;
    let cut = false;
    for (;;) {
      const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${bearer}` },
        body: JSON.stringify(args),
        signal: controller.signal,
      });
      if (res.ok) {
        const rows: unknown = await res.json();
        return Array.isArray(rows) ? rows : null;
      }
      if (res.status === 401 && bearer !== key) {
        bearer = key;
        continue;
      }
      const failure = (await res.json().catch(() => null)) as { code?: unknown } | null;
      if (failure?.code !== CUT_SHORT || cut || bearer !== key || controller.signal.aborted) return null;
      cut = true;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
