import { createBrowserClient as _createBrowserClient, createServerClient as _createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { makeTimeoutFetch } from '@tricigo/api/timeoutFetch';
import { recoveryAwareFetch, watchPasswordRecovery } from './passwordRecovery';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/**
 * Create a Supabase client for use in the browser (client components).
 * @supabase/ssr keeps one instance per page, so every caller gets the same
 * client. It is also the one @tricigo/api's services use (sharedClient.ts).
 * Every request is bounded by a timeout, as in @tricigo/api's own client.
 */
export function createBrowserClient() {
  // The client exchanges a reset link's code as soon as it is created. Its fetch marks
  // the session that exchange opens, and /reset-password reads the mark
  // (passwordRecovery.ts). The fetch gets the client through `ref`: auth-js only fetches
  // after this call returned.
  const ref: { client?: SupabaseClient } = {};
  const client = _createBrowserClient(supabaseUrl, supabaseAnonKey, {
    global: { fetch: recoveryAwareFetch(makeTimeoutFetch(), () => ref.client) },
  });
  ref.client = client;
  watchPasswordRecovery(client);
  return client;
}

/**
 * Create a Supabase client for use in Next.js middleware.
 * Reads/writes auth tokens via request/response cookies.
 */
export function createMiddlewareClient(request: NextRequest) {
  const response = NextResponse.next({ request: { headers: request.headers } });

  const supabase = _createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  return { supabase, response };
}
