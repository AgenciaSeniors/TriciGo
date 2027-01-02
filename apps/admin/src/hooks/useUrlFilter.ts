import { useEffect, useRef } from 'react';

/**
 * Opens a list with the filter its link carries (/incidents?status=open): calls `apply` once, on
 * mount, when the query has `name` with one of the allowed values.
 *
 * In an effect and from window.location, not a lazy initializer or useSearchParams: those bring a
 * hydration mismatch or need a Suspense boundary. A list that uses it must ignore the answer of
 * its first, unfiltered request if it comes late (useRequestGuard).
 */
export function useUrlFilter<T extends string>(name: string, allowed: readonly T[], apply: (value: T) => void): void {
  const latest = useRef({ name, allowed, apply });
  useEffect(() => {
    const { name: key, allowed: values, apply: run } = latest.current;
    const value = new URLSearchParams(window.location.search).get(key);
    if (value !== null && (values as readonly string[]).includes(value)) run(value as T);
  }, []);
}
